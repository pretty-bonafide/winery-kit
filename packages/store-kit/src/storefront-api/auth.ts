import type { StorefrontApiConfig } from './config.js';
import { hasPageSignedOut } from './page-sign-out.js';

export interface AnonymousCustomerSession {
  status: 'anonymous';
}

export interface AuthenticatedCustomerSession {
  status: 'authenticated';
  customer: {
    id: string;
    firstName?: string;
    email?: string;
  };
  /** The winery has custom prices switched on. Says nothing about this customer. */
  customPricesEnabled?: true;
}

export type CustomerSessionView = AnonymousCustomerSession | AuthenticatedCustomerSession;

export interface StorefrontAuthClient {
  createLoginUrl(returnTo: string): string;
  getSession(): Promise<CustomerSessionView>;
  /** `POST /auth/logout` with the token of the cart the page holds. The store
   * moves that cart into the customer's account and says in `cart` what became
   * of it (`moved`, `nothing_to_move`, `kept_for_checkout`, `token_not_valid`,
   * `not_signed_in`). No `cart` without a token, or from an older store. */
  logout(cartToken?: string): Promise<CustomerSessionView & { cart?: string }>;
  refresh(): Promise<boolean>;
  startLogin(returnTo: string): void;
}

export interface StorefrontAuthClientOptions {
  fetcher?: typeof fetch;
}

export class StorefrontAuthError extends Error {
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, options: { code?: string; status?: number } = {}) {
    super(message);
    this.name = 'StorefrontAuthError';
    this.code = options.code;
    this.status = options.status;
  }
}

export function createStorefrontAuthClient(
  config: StorefrontApiConfig,
  options: StorefrontAuthClientOptions = {},
): StorefrontAuthClient {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  // Credentialed auth calls MUST hit the platform origin directly: pg_pub_at /
  // pg_pub_rt are set on the platform host during the hosted OTP flow, so a
  // same-origin proxy never sees them and every session read comes back
  // anonymous.
  const requestBaseUrl = `${baseUrl}/auth`;
  const fetcher = options.fetcher ?? fetch;

  function createLoginUrl(returnTo: string) {
    const url = new URL(`${baseUrl}/auth/login`);
    url.searchParams.set('return_to', returnTo);
    url.searchParams.set('key', config.publishableKey);
    return url.toString();
  }

  // A navigation the visitor starts, not a background request: allowed on a
  // page that has signed out (page-sign-out.ts), where it is how the page's
  // account link recovers.
  function startLogin(returnTo: string) {
    window.location.assign(createLoginUrl(returnTo));
  }

  async function request(path: string, init: RequestInit = {}) {
    // A page that has signed out (page-sign-out.ts) sends nothing more, a
    // renewal inside a read included.
    if (hasPageSignedOut()) {
      throw new StorefrontAuthError('This page has signed out; reload it.', { code: 'signed_out' });
    }
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    headers.set('X-Publishable-Key', config.publishableKey);

    return fetcher(`${requestBaseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers,
    });
  }

  async function getSession() {
    return readSession({ retryExpiredToken: true });
  }

  async function readSession(options: { retryExpiredToken: boolean }) {
    const response = await request('/session');

    if (response.status === 401) {
      const body = await readJsonBody(response);
      if (isTokenExpired(body) && options.retryExpiredToken && (await refresh())) {
        return readSession({ retryExpiredToken: false });
      }
      throw toAuthError(response, body, 'Customer session is not available.');
    }

    const body = await readJsonBody(response);
    if (!response.ok) throw toAuthError(response, body, 'Customer session is not available.');

    return parseCustomerSessionView(body);
  }

  async function refresh() {
    const response = await request('/refresh', { method: 'POST' });
    if (response.status === 401) return false;
    if (!response.ok) {
      const body = await readJsonBody(response);
      throw toAuthError(response, body, 'Customer session could not be refreshed.');
    }
    return true;
  }

  // One request, never renewed. Only the endpoint's own 2xx, read to its end,
  // means the sign-in is over: a redirect is not followed, so it fails like any
  // other non-2xx, and so does an answer that breaks off. An older store may
  // answer with no `cart`, or with no body at all.
  async function logout(cartToken?: string) {
    const response = await request('/logout', {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cartToken }),
    });
    if (response.ok) {
      const text = await response.text();
      const body = text === '' ? null : parseJson(text);
      if (body === undefined) {
        throw new StorefrontAuthError('The answer to the sign-out broke off.', {
          code: 'incomplete_answer',
        });
      }
      const cart = getString(asRecord(body), 'cart') ?? undefined;
      return { status: 'anonymous' as const, cart };
    }
    // A browser shows a redirect it did not follow as an opaque response with
    // status 0: no HTTP status to report.
    if (response.type === 'opaqueredirect' || response.status === 0) {
      throw new StorefrontAuthError('The store redirected the sign-out.', { code: 'redirected' });
    }
    throw toAuthError(response, await readJsonBody(response), 'Sign out failed.');
  }

  return {
    createLoginUrl,
    getSession,
    logout,
    refresh,
    startLogin,
  };
}

function normalizeBaseUrl(baseUrl: string) {
  return baseUrl.replace(/\/+$/, '');
}

async function readJsonBody(response: Response) {
  const text = await response.text();
  return parseJson(text) ?? null;
}

/** `undefined` when `text` is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function parseCustomerSessionView(value: unknown): CustomerSessionView {
  const record = asRecord(value);
  if (record?.status === 'anonymous') return { status: 'anonymous' };

  if (record?.status === 'authenticated') {
    const customer = asRecord(record.customer);
    const id = getString(customer, 'id');
    if (!id) throw invalidSessionError();

    const firstName = getString(customer, 'firstName');
    const email = getString(customer, 'email');

    return {
      status: 'authenticated',
      customer: {
        id,
        ...(firstName ? { firstName } : {}),
        ...(email ? { email } : {}),
      },
      ...(record.customPricesEnabled === true ? { customPricesEnabled: true } : {}),
    };
  }

  throw invalidSessionError();
}

function isTokenExpired(value: unknown) {
  return getString(asRecord(value), 'error') === 'token_expired';
}

function toAuthError(response: Response, body: unknown, fallbackMessage: string) {
  const record = asRecord(body);
  const error = asRecord(record?.error);
  const message =
    getString(error, 'message') ??
    getString(record, 'message') ??
    getString(record, 'error') ??
    fallbackMessage;
  const code = getString(error, 'code') ?? getString(record, 'code') ?? getString(record, 'error');

  return new StorefrontAuthError(message, {
    code: code ?? undefined,
    status: response.status,
  });
}

function invalidSessionError() {
  return new StorefrontAuthError('Storefront API returned an unexpected auth session response.');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function getString(record: Record<string, unknown> | null | undefined, key: string) {
  const value = record?.[key];
  return typeof value === 'string' ? value : null;
}
