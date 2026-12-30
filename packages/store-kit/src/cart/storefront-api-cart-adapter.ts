import type { z } from 'zod';
import { hasPageSignedOut } from '../storefront-api/page-sign-out.js';
import { lastSignOut } from '../storefront-api/sign-out-try.js';
import { cartRefusalOf } from './cart-refusal.js';
import {
  guardCartTokenStorage,
  noteAdapterTokenStorage,
  refuseCartAfterSignOut,
} from './cart-token-sign-out.js';
import type {
  AddToCartInput,
  CartAdapter,
  CartAddInput,
  CartAddResult,
  CartErrorCode,
  CartQuote,
  CartSnapshot,
  CreateCheckoutInput,
  SavedCart,
} from './cart-types.js';
import { CartRequestError, CartUnreadError } from './cart-types.js';
import { checkoutSessionBodyOf } from './checkout-input.js';
import {
  normalizeStorefrontCartResponse,
  normalizeStorefrontQuotePromotions,
  storefrontCartCreateResponseSchema,
  storefrontCartResponseSchema,
  storefrontCheckoutSessionResponseSchema,
  storefrontQuoteTotals,
  storefrontSavedCartSchema,
} from './storefront-api-schemas.js';

export const DEFAULT_CART_TOKEN_STORAGE_KEY = 'wine_turbo_public_cart_token';

export interface CartTokenStorage {
  getCartToken(): string | null;
  setCartToken(token: string): void;
  clearCartToken(): void;
}

export interface StorefrontApiCartAdapterOptions {
  baseUrl: string;
  publishableKey: string;
  checkoutOrigin?: string;
  tokenStorage?: CartTokenStorage;
  tokenStorageKey?: string;
  fetcher?: typeof fetch;
  /** Default `'include'`: cart and checkout requests carry the store's sign-in
   * cookies. A 0.7.x site that holds its own session keeps `'omit'`
   * (`CartRuntime` passes it when given `customerContextApi`). */
  credentials?: RequestCredentials;
  now?: () => Date;
  /** Mints a gift-card add's `idempotencyKey` (8–128 of `[A-Za-z0-9_-]`).
   * Default: a random UUID. Tests pass a fixed one. */
  mintIdempotencyKey?: () => string;
}

interface StorefrontRequestOptions {
  body?: unknown;
  cartToken?: string;
  method?: string;
  signal?: AbortSignal;
}

/** The cart token in local storage under `key`. Once this page has signed out
 * (storefront-api/page-sign-out.ts) `setCartToken` writes nothing: a token
 * written then would name the signed-out customer's cart on the next page
 * load. Reads and clears are unchanged (the sign-out clears through it). */
export function createLocalStorageCartTokenStorage(
  key = DEFAULT_CART_TOKEN_STORAGE_KEY,
): CartTokenStorage {
  return {
    getCartToken() {
      if (typeof window === 'undefined') return null;
      return window.localStorage.getItem(key);
    },
    setCartToken(token: string) {
      if (typeof window === 'undefined' || hasPageSignedOut()) return;
      window.localStorage.setItem(key, token);
    },
    clearCartToken() {
      if (typeof window === 'undefined') return;
      window.localStorage.removeItem(key);
    },
  };
}

export function createEmptyCartSnapshot(now: () => Date = () => new Date()): CartSnapshot {
  return {
    id: 'empty-cart',
    currency: 'USD',
    itemCount: 0,
    subtotal: 0,
    checkoutUrl: '',
    lines: [],
    updatedAt: now().toISOString(),
  };
}

/** How long making a new cart, or reading one or its quote, may take before it fails. */
const CART_DEADLINE_MS = 10_000;

function cartNotAvailableError() {
  return new CartRequestError({
    code: 'cart_unavailable',
    message: 'Cart is not available.',
    isTechnical: true,
  });
}

/** Runs a request and the reading of its body under the deadline. */
async function withDeadline<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    deadline = setTimeout(() => {
      reject(cartNotAvailableError());
      controller.abort();
    }, CART_DEADLINE_MS);
  });
  try {
    return await Promise.race([run(controller.signal), timedOut]);
  } finally {
    clearTimeout(deadline);
  }
}

export function createStorefrontApiCartAdapter(
  options: StorefrontApiCartAdapterOptions,
): CartAdapter {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetcher: typeof fetch = options.fetcher ?? ((input, init) => fetch(input, init));
  // Every request goes out through here: once this page has signed out
  // (storefront-api/page-sign-out.ts) nothing is sent, the renewal and the
  // retry inside a request included; the call rejects with `signed_out`.
  const send: typeof fetch = (input, init) => {
    refuseCartAfterSignOut();
    return fetcher(input, init);
  };
  // Every token read, write and clear goes through the sign-out guard: once the
  // store confirmed a sign-out on this page, the adapter leaves the storage
  // alone. A late write (a held `POST /carts`) is dropped, and so is a late
  // clear (the 404 and rejected-token recoveries below), which could otherwise
  // remove a token another tab has since saved under the same key.
  const ownStorage =
    options.tokenStorage ?? createLocalStorageCartTokenStorage(options.tokenStorageKey);
  const tokenStorage = guardCartTokenStorage(ownStorage);
  const now = options.now ?? (() => new Date());
  // The store's sign-in cookies ride every cart request, so the platform
  // decides each one for the customer signed in on the store, or for an
  // anonymous visitor. A 0.7.x site that holds its own session passes 'omit'.
  const credentials = options.credentials ?? 'include';
  const mintIdempotencyKey = options.mintIdempotencyKey ?? (() => crypto.randomUUID());

  async function request(path: string, requestOptions: StorefrontRequestOptions = {}) {
    const headers = new Headers({
      Accept: 'application/json',
      'X-Publishable-Key': options.publishableKey,
    });

    if (requestOptions.cartToken) {
      headers.set('X-Cart-Token', requestOptions.cartToken);
    }

    const init: RequestInit = {
      credentials,
      headers,
      method: requestOptions.method ?? 'GET',
      // Never followed: a redirect would carry the cart token (and the
      // cookies) to wherever it points. It fails like any network failure.
      redirect: 'error',
      signal: requestOptions.signal,
    };

    if (requestOptions.body !== undefined) {
      headers.set('Content-Type', 'application/json');
      init.body = JSON.stringify(requestOptions.body);
    }

    const response = await send(`${baseUrl}${path}`, init);
    // Today's platform can answer a request carrying an expired sign-in cookie
    // `401 token_expired`: renew once and retry once, then the answer stands.
    // Only when cookies are sent; nothing is shared with the session read.
    if (credentials !== 'include' || response.status !== 401) return response;
    if (getErrorReason(await readJsonBody(response.clone())) !== 'token_expired') return response;
    const renewed = await send(`${baseUrl}/auth/refresh`, {
      credentials,
      headers: { Accept: 'application/json', 'X-Publishable-Key': options.publishableKey },
      method: 'POST',
      redirect: 'error',
      signal: requestOptions.signal,
    }).catch(() => null);
    // A caller that cancelled meanwhile gets its abort, and no retry is sent.
    // Not `throwIfAborted`, which Safari 15 lacks.
    if (requestOptions.signal?.aborted)
      throw requestOptions.signal.reason ?? new DOMException('Aborted', 'AbortError');
    return renewed?.ok ? send(`${baseUrl}${path}`, init) : response;
  }

  // Every add waiting for the first cart waits for this one request, so it has a
  // deadline. The token is saved only when it came in time: a late one must not
  // replace the cart made after it.
  async function createCartToken() {
    const signedOutBefore = lastSignOut();
    const { cartToken } = await withDeadline(async (signal) =>
      parseJsonResponse(
        await request('/carts', { method: 'POST', signal }),
        storefrontCartCreateResponseSchema,
        'cart_unavailable',
      ),
    );
    // Another tab has signed out since: this cart was that customer's.
    if (lastSignOut() !== signedOutBefore) throw cartNotAvailableError();
    tokenStorage.setCartToken(cartToken);
    return cartToken;
  }

  // Adds are written per line, so several can need the first cart at once (one
  // press adds every chosen ticket class). They share one `POST /carts`: a
  // second would replace the first's token and lose what was added to it.
  let creatingCart: Promise<string> | null = null;
  function createSharedCartToken() {
    creatingCart ??= createCartToken().finally(() => {
      creatingCart = null;
    });
    return creatingCart;
  }

  async function ensureCartToken() {
    return tokenStorage.getCartToken() ?? createSharedCartToken();
  }

  /** Drops `token`, unless another request has already replaced it. */
  function dropCartToken(token: string) {
    if (tokenStorage.getCartToken() === token) tokenStorage.clearCartToken();
  }

  // A 401 rejecting the SIGNED CART TOKEN (tampered, cross-org, or signed with
  // a rotated platform secret) is permanent: tokens carry no expiry, so the
  // adapter would resend the same bad token forever and every cart view would
  // error until the visitor cleared localStorage by hand. Recovery is to drop
  // the token and start a clean cart — mirroring the 404 purged-cart path. The
  // one 401 that must NOT reset is the customer-auth refresh contract
  // (`token_expired`): that is about the pg_pub_at cookie on credentialed
  // calls, and the cart token itself is still valid.
  function isCartTokenRejection(error: unknown): error is CartRequestError {
    return (
      error instanceof CartRequestError && error.status === 401 && error.reason !== 'token_expired'
    );
  }

  function resetRejectedCartToken(op: string, token: string) {
    // Operational signal, mirroring the product-read breadcrumbs in
    // products.ts: a burst of these means outstanding cart tokens stopped
    // verifying (e.g. the platform cart-token secret was rotated).
    console.error(`[storefront] cart token rejected (401) on ${op} -> dropping token, cart reset`);
    dropCartToken(token);
  }

  function getCart(signal?: AbortSignal) {
    return signal ? readCart(signal) : withDeadline(readCart);
  }

  // The write is stored, so a failed read after it is not a failed write.
  async function readWrittenCart(lineId?: string): Promise<CartAddResult> {
    try {
      const cart = await getCart();
      return lineId ? { ...cart, addedLineId: lineId } : cart;
    } catch {
      throw new CartUnreadError(lineId);
    }
  }

  async function readCart(signal: AbortSignal) {
    const cartToken = tokenStorage.getCartToken();
    if (!cartToken) return createEmptyCartSnapshot(now);

    const response = await request('/carts/current', { cartToken, signal });
    if (response.status === 404) {
      // The platform purged or expired this cart — a stored token would 404 on
      // every refresh forever. Drop it and start clean instead of surfacing a
      // permanent "cart unavailable" error.
      dropCartToken(cartToken);
      return createEmptyCartSnapshot(now);
    }
    let cart: z.infer<typeof storefrontCartResponseSchema>;
    try {
      cart = await parseJsonResponse(response, storefrontCartResponseSchema, 'cart_unavailable');
    } catch (error) {
      if (isCartTokenRejection(error)) {
        resetRejectedCartToken('cart read', cartToken);
        return createEmptyCartSnapshot(now);
      }
      throw error;
    }
    return normalizeStorefrontCartResponse(cart, { now });
  }

  // Order promotions come from the checkout quote, a separate and heavier read
  // than the cart. The store calls this only when promotions are visible (the
  // cart sheet is open and has lines), never as part of getCart().
  function getQuote(signal?: AbortSignal) {
    return signal ? readQuote(signal) : withDeadline(readQuote);
  }

  async function readQuote(signal: AbortSignal): Promise<CartQuote> {
    const cartToken = tokenStorage.getCartToken();
    if (!cartToken) return { promotions: [] };
    const response = await request('/checkout/quote', {
      cartToken,
      method: 'POST',
      signal,
    });
    // A failed quote rejects; the store logs it, shows no promotions, and
    // retries on the next sheet open or cart change.
    await parseOkResponse(response, 'cart_request_failed');
    const quote: unknown = await response.json();
    return {
      promotions: normalizeStorefrontQuotePromotions(quote),
      totals: storefrontQuoteTotals(quote),
    };
  }

  async function getPromotions(signal?: AbortSignal) {
    return (await getQuote(signal)).promotions;
  }

  async function addItem(input: CartAddInput): Promise<CartAddResult> {
    // One key per add, minted before the first request and sent unchanged on
    // every retry below (and on the token-renewal retry inside `request`), so a
    // retried gift-card add answers the card the first attempt wrote.
    const idempotencyKey = input.kind === 'gift-card' ? mintIdempotencyKey() : undefined;
    const body = cartAddRequestBody(input, idempotencyKey);
    const cartToken = await ensureCartToken();
    const response = await request('/carts/current/items', {
      body,
      cartToken,
      method: 'POST',
    });
    let added: Response = response;
    try {
      await parseOkResponse(response, 'item_unavailable');
    } catch (error) {
      if (!isCartTokenRejection(error)) throw error;
      // The stored token is dead; the add is still what the visitor asked for —
      // mint a clean cart and retry exactly once instead of failing the click.
      resetRejectedCartToken('add item', cartToken);
      const freshToken = await ensureCartToken();
      const retry = await request('/carts/current/items', {
        body,
        cartToken: freshToken,
        method: 'POST',
      });
      await parseOkResponse(retry, 'item_unavailable');
      added = retry;
    }
    return readWrittenCart(await readAddedLineId(added));
  }

  /** `null` removes the line. */
  async function writeLine(lineId: string, quantity: number | null) {
    if (quantity !== null && (!Number.isInteger(quantity) || quantity < 0)) {
      throw new CartRequestError({
        code: 'invalid_quantity',
        message: 'Quantity must be 0 or greater.',
        isTechnical: true,
      });
    }
    const cartToken = await requireCartToken();
    const response = await request(`/carts/current/items/${encodeURIComponent(lineId)}`, {
      cartToken,
      ...(quantity === null ? { method: 'DELETE' } : { body: { quantity }, method: 'PATCH' }),
    });
    try {
      await parseOkResponse(
        response,
        quantity === null ? 'cart_request_failed' : 'invalid_quantity',
      );
    } catch (error) {
      // The line ids belonged to the dead token's cart — nothing to mutate.
      // Reset and let the next read report the now-empty cart.
      if (!isCartTokenRejection(error)) throw error;
      resetRejectedCartToken(quantity === null ? 'item removal' : 'item update', cartToken);
    }
  }

  async function updateItem(lineId: string, quantity: number) {
    await writeLine(lineId, quantity);
    return readWrittenCart();
  }

  async function removeItem(lineId: string) {
    await writeLine(lineId, null);
    return readWrittenCart();
  }

  async function createCheckout(input?: CreateCheckoutInput) {
    const cartToken = await requireCartToken();
    const response = await request('/checkout/session', {
      body: checkoutSessionBodyOf(input),
      cartToken,
      method: 'POST',
    });
    let session: z.infer<typeof storefrontCheckoutSessionResponseSchema>;
    try {
      session = await parseJsonResponse(
        response,
        storefrontCheckoutSessionResponseSchema,
        'checkout_unavailable',
      );
    } catch (error) {
      if (!isCartTokenRejection(error)) throw error;
      // There is no cart to check out — reset, and surface a human message
      // (cart error messages render verbatim in the sidebar).
      resetRejectedCartToken('checkout', cartToken);
      throw new CartRequestError({
        code: 'cart_unavailable',
        message: 'Your cart expired and was reset — please add your wines again.',
        status: 401,
      });
    }
    return { url: applyCheckoutOrigin(session.checkoutUrl, options.checkoutOrigin) };
  }

  // An older store answers 404. Anything but a count above 0 is nothing to show.
  async function getSavedCart(): Promise<SavedCart | null> {
    const cartToken = tokenStorage.getCartToken() ?? undefined;
    const response = await request('/carts/saved', { cartToken });
    if (!response.ok) return null;
    const saved = storefrontSavedCartSchema.safeParse(await readJsonBody(response));
    if (!saved.success) return null;
    // The API address may be relative, as in the page's own requests.
    const storeUrl = new URL(baseUrl, globalThis.document?.baseURI);
    return { itemCount: saved.data.itemCount, url: new URL('/cart', storeUrl).href };
  }

  async function requireCartToken() {
    const cartToken = tokenStorage.getCartToken();
    if (!cartToken) throw cartNotAvailableError();
    return cartToken;
  }

  // Once this page has signed out, no call sends anything (`send`) and none is
  // answered: whatever a call would have resolved or rejected with, it settles
  // with `signed_out`, so nothing the store sends back reaches a caller.
  function honoursSignOut<A extends unknown[], R>(run: (...args: A) => Promise<R>) {
    return async (...args: A): Promise<R> => {
      let result: R;
      try {
        result = await run(...args);
      } catch (error) {
        refuseCartAfterSignOut();
        throw error;
      }
      refuseCartAfterSignOut();
      return result;
    };
  }

  const adapter: CartAdapter = {
    getCart: honoursSignOut(getCart),
    getPromotions: honoursSignOut(getPromotions),
    getQuote: honoursSignOut(getQuote),
    addItem: honoursSignOut(addItem),
    updateItem: honoursSignOut(updateItem),
    removeItem: honoursSignOut(removeItem),
    writeQuantity: honoursSignOut((lineId, quantity) =>
      writeLine(lineId, quantity === 0 ? null : quantity),
    ),
    createCheckout: honoursSignOut(createCheckout),
    getSavedCart: honoursSignOut(getSavedCart),
  };
  // A sign-out sends and removes the token of the adapter the cart store uses.
  noteAdapterTokenStorage(adapter, ownStorage);
  return adapter;
}

function normalizeBaseUrl(baseUrl: string) {
  return baseUrl.replace(/\/+$/, '');
}

function applyCheckoutOrigin(checkoutUrl: string, checkoutOrigin?: string) {
  if (!checkoutOrigin) return checkoutUrl;

  try {
    const url = new URL(checkoutUrl);
    const origin = new URL(checkoutOrigin);
    url.protocol = origin.protocol;
    url.host = origin.host;
    return url.toString();
  } catch {
    return checkoutUrl;
  }
}

/** The `POST /carts/current/items` body for one add (pure). A product add is
 * `{ productVariationId, quantity }`, as before; a configured bundle adds its
 * `configuration` and `expectedUnitPriceCents`; a gift card is the platform's
 * `gift_card` arm with the given `idempotencyKey`. Throws `CartRequestError`
 * for an input the platform could never accept. */
export function cartAddRequestBody(
  input: CartAddInput,
  idempotencyKey?: string,
): Record<string, unknown> {
  switch (input.kind) {
    case 'gift-card': {
      if (!idempotencyKey) throw invalidAdd('A gift-card add needs an idempotency key.');
      if (!Number.isInteger(input.amountCents) || input.amountCents < 1) {
        throw invalidAdd('A gift card needs a whole amount in cents.');
      }
      return {
        kind: 'gift_card',
        productId: input.productId,
        amountCents: input.amountCents,
        recipientEmail: input.recipientEmail,
        ...(input.message === undefined ? {} : { message: input.message }),
        idempotencyKey,
      };
    }
    case 'configured-bundle': {
      const quantity = addQuantity(input.quantity);
      if (input.choices.length === 0) {
        throw invalidAdd('A configured bundle needs at least one chosen wine.');
      }
      return {
        productVariationId: input.productVariationId,
        quantity,
        configuration: {
          choices: input.choices.map(({ candidateVariationId, units }) => ({
            candidateVariationId,
            units,
          })),
          modifierIds: input.modifierIds ?? [],
        },
        ...(input.expectedUnitPriceCents === undefined
          ? {}
          : { expectedUnitPriceCents: input.expectedUnitPriceCents }),
      };
    }
    default: {
      const quantity = addQuantity(input.quantity);
      return { productVariationId: getPurchaseOptionId(input), quantity };
    }
  }
}

function addQuantity(value: number | undefined) {
  const quantity = value ?? 1;
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new CartRequestError({
      code: 'invalid_quantity',
      message: 'Quantity must be at least 1.',
      isTechnical: true,
    });
  }
  return quantity;
}

function invalidAdd(message: string) {
  return new CartRequestError({
    code: 'item_unavailable',
    message,
    recoverable: false,
    isTechnical: true,
  });
}

// The add's answer is `{ draftId, itemId, productId, unitPriceCents }`. An
// answer the kit cannot read costs only the id, never the add.
async function readAddedLineId(response: Response): Promise<string | undefined> {
  // The add is stored, also when its answer breaks off.
  const body = asRecord(await readJsonBody(response).catch(() => null));
  return getString(body, 'itemId') ?? undefined;
}

function getPurchaseOptionId(input: AddToCartInput) {
  const purchaseOptionId = input.purchaseOptionId ?? input.variantId;
  if (!purchaseOptionId) {
    throw invalidAdd('A purchase option id is required for the public storefront API.');
  }
  return purchaseOptionId;
}

async function parseOkResponse(response: Response, fallbackCode: CartErrorCode) {
  if (!response.ok) throw await toCartRequestError(response, fallbackCode);
}

async function parseJsonResponse<T>(
  response: Response,
  schema: z.ZodType<T>,
  fallbackCode: CartErrorCode,
): Promise<T> {
  if (!response.ok) throw await toCartRequestError(response, fallbackCode);

  const data = (await response.json()) as unknown;
  const parsed = schema.safeParse(data);

  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const issuePath = firstIssue?.path.length ? firstIssue.path.join('.') : 'response';

    throw new CartRequestError({
      code: fallbackCode,
      message: `Storefront API returned an unexpected ${issuePath} value.`,
      recoverable: false,
      status: response.status,
      isTechnical: true,
    });
  }

  return parsed.data;
}

async function toCartRequestError(
  response: Response,
  fallbackCode: CartErrorCode,
): Promise<CartRequestError> {
  const body = await readJsonBody(response);
  const reason = getErrorReason(body);
  const text = getErrorMessage(body);
  // A bare `{"error":"token_expired"}` is a code, and says nothing to a shopper.
  const message =
    text ??
    getString(asRecord(body), 'error') ??
    `Storefront API request failed with status ${response.status}.`;

  const refusal = cartRefusalOf(response.status, body);

  return new CartRequestError({
    code: mapErrorCode(response.status, reason, fallbackCode),
    message,
    status: response.status,
    quantityLimit: getErrorQuantityLimit(body),
    reason: reason ?? undefined,
    ...(refusal === undefined ? {} : { refusal }),
    ...(text === null ? { isTechnical: true } : {}),
  });
}

async function readJsonBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

// `data.reason` values shipped by the platform (docs/storefront-api-pdp-modifications.md M5).
const REASON_CODE_MAP: Record<string, CartErrorCode> = {
  exceeds_limit: 'allocation_exceeded',
  insufficient_stock: 'item_unavailable',
  out_of_stock: 'item_unavailable',
  invalid_request: 'invalid_quantity',
  invalid_input: 'invalid_input',
  not_offered: 'item_unavailable',
  price_changed: 'price_changed',
  configuration_required: 'configuration_refused',
  configuration_refused: 'configuration_refused',
  gift_card_not_found: 'gift_card_refused',
  gift_card_amount_not_offered: 'gift_card_refused',
  gift_card_requires_gift_line: 'gift_card_refused',
  idempotency_key_reused: 'gift_card_refused',
  ticket_sales_not_open: 'ticket_refused',
  ticket_sales_closed: 'ticket_refused',
  ticket_sold_out: 'ticket_refused',
  ticket_not_listed: 'ticket_refused',
  ticket_not_enough_seats: 'ticket_refused',
  quantity_fixed: 'quantity_fixed',
  component_line_fixed: 'quantity_fixed',
};

function mapErrorCode(
  status: number,
  reason: string | null,
  fallbackCode: CartErrorCode,
): CartErrorCode {
  if (status === 401) return 'authentication_required';
  if (status === 403) return 'item_unavailable';
  if (status === 404) return 'cart_unavailable';
  if (!reason) return fallbackCode;

  const mapped = REASON_CODE_MAP[reason];
  if (mapped) return mapped;

  // Transitional substring fallback for bodies that predate the structured
  // `data.reason` contract; the exact map above is authoritative.
  if (reason.includes('stock') || reason.includes('unavailable')) return 'item_unavailable';
  if (reason.includes('quantity') || reason.includes('invalid')) return 'invalid_quantity';
  if (reason.includes('allocation') || reason.includes('entitlement') || reason.includes('limit')) {
    return 'allocation_exceeded';
  }

  return fallbackCode;
}

/** The text the store wrote for the shopper. One of only spaces is none. */
function getErrorMessage(value: unknown): string | null {
  const record = asRecord(value);
  const error = asRecord(record?.error);

  const texts = [getString(error, 'message'), getString(record, 'message')];
  return texts.find((text) => text?.trim()) ?? null;
}

function getErrorReason(value: unknown): string | null {
  const record = asRecord(value);
  const error = asRecord(record?.error);
  const data = asRecord(error?.data) ?? asRecord(record?.data);

  return (
    (
      getString(data, 'reason') ??
      getString(error, 'code') ??
      getString(record, 'reason') ??
      getString(record, 'code') ??
      // The platform's bare `{"error":"token_expired"}` shape (auth-routes
      // credentialedJson) — the error field IS the reason when it's a string.
      getString(record, 'error') ??
      null
    )?.toLowerCase() ?? null
  );
}

// `data.quantityLimit` accompanies `exceeds_limit` errors (M5) and mirrors the
// availability read's block — lets the PDP stepper cap quantity client-side.
function getErrorQuantityLimit(
  value: unknown,
): { limit: number; redeemed: number; available: number } | undefined {
  const record = asRecord(value);
  const error = asRecord(record?.error);
  const data = asRecord(error?.data) ?? asRecord(record?.data);
  const quantityLimit = asRecord(data?.quantityLimit);
  if (!quantityLimit) return undefined;

  const { limit, redeemed, available } = quantityLimit;
  if (typeof limit !== 'number' || typeof redeemed !== 'number' || typeof available !== 'number') {
    return undefined;
  }

  return { limit, redeemed, available };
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
