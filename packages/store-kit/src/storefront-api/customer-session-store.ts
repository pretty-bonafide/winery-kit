// The page's one read of the customer's sign-in on the store, shared by every
// consumer: purchase panels and any account link a site renders.
//
// The store (the platform's host on the winery's own domain) holds the sign-in
// in HttpOnly cookies. A page calls the public storefront API on that host
// directly and the browser attaches the cookies, so nothing here sees, holds or
// stores a customer token. This module reads who is signed in (once per page
// load), starts a sign-in (a full page visit to the store), and ends one.
//
// The read happens once, with three exceptions: another tab's sign-out while it
// runs starts it again, Try again after a failed one does (`retryRead`), and a
// page that comes back checks that the customer it shows is still signed in: one
// the Back button brings back, and, where the winery has custom prices, one that
// was hidden. There the customer's own prices are hidden from the moment the page
// is left until the check has answered. A sign-out reloads the page, which ends
// every request in flight, so nothing has to be reconciled. A document that
// outlives its own sign-out is ended in place: the sign-out marks the page signed
// out (page-sign-out.ts), and from then on every kit store has forgotten the
// customer, sends nothing and applies nothing in flight.
//
// Beyond the page it keeps two things in local storage (sign-out-try.ts): the
// note of a sign-out that got no confirmation, and the time of the last
// confirmed one, which tells this site's other open tabs.
//
// One limit: the browser attaches the store's cookies only where the page and
// the store share a registrable domain (`www.example.com` and
// `store.example.com`). On any other host (a preview on another domain,
// `localhost`) the read answers anonymous and the visitor is shown signed out.
import {
  cartTokenStorageForSignOut,
  endCartTokenForSignOut,
  readCartTokenForSignOut,
  signOutWithCartClosed,
} from '../cart/cart-token-sign-out.js';
import { createLocalStorageCartTokenStorage } from '../cart/storefront-api-cart-adapter.js';
import { TOUCH_QUERY_PARAMS } from '../utm/core.js';
import {
  type AuthenticatedCustomerSession,
  type CustomerSessionView,
  createStorefrontAuthClient,
} from './auth.js';
import type { StorefrontApiConfig } from './config.js';
import { hearOtherTabs, type PageSession, stopHearingOtherTabs } from './other-tab-sign-out.js';
import { hasPageSignedOut, markPageSignedOut, onPageSignedOut } from './page-sign-out.js';
import {
  endsSentCart,
  forgetSignOutTry,
  isRefusal,
  noteSignOutTry,
  tellOtherTabsSignedOut,
} from './sign-out-try.js';

/** How long the page's session read may take before it is `unknown`. Bounds
 * how long a buy button waits on the sign-in. A sign-out has the same
 * deadline. */
export const CUSTOMER_SESSION_DEADLINE_MS = 6000;

export type CustomerSessionStatus = 'pending' | 'authenticated' | 'anonymous' | 'unknown';

export interface CustomerSessionState {
  /** `pending` until the page's read has ended; then `authenticated` or
   * `anonymous` as the store answered, or `unknown` when the read failed, was
   * answered with an error, or ran past `CUSTOMER_SESSION_DEADLINE_MS`.
   * Render `unknown` as signed out. It causes nothing else. */
  status: CustomerSessionStatus;
  /** The signed-in customer, for display only (an account greeting). Never an
   * authorization fact: the platform decides every request itself. */
  customer: AuthenticatedCustomerSession['customer'] | null;
  /** Whether the customer's own prices may show. Absent where nobody can have
   * any: a visitor, a winery without custom prices, or a site without
   * `showCustomerPrices`. `on` once the read said who is signed in; `away` while
   * the page is hidden or left; `checking` while it is asked again; `failed` when
   * that got no answer. Only `on` shows them. */
  customPrices?: 'on' | 'away' | 'checking' | 'failed';
}

export interface ConfigureCustomerSessionOptions {
  /** The same value the cart uses. On a page with no `CartRuntime`, or with a
   * cart adapter the kit did not make, a sign-out sends and removes the cart
   * token under its `tokenStorageKey` (the default key when none is set). */
  storefrontApi: StorefrontApiConfig & { tokenStorageKey?: string };
  fetcher?: typeof fetch;
}

export interface CustomerSignOutOptions {
  /** Where to go once the store has ended the sign-in: an http(s) URL on the
   * page's own origin, or sign-out is refused before it is sent. Default: the
   * current page. A URL that is the current document (a fragment at most
   * differs) is gone to and then reloaded, never left standing. */
  redirectTo?: string;
}

/** Why `signOut()` rejected. In every case nothing changed on the page: the
 * cart, session and page are as they were, so show the shopper that the
 * sign-out failed and offer it again. With a `status` below 500 the store
 * refused and the shopper is still signed in. With one from 500 up (`503`,
 * `code` `sign_out_unavailable`), or with none (the store could not be reached;
 * `code` `redirected`, `incomplete_answer`, or `timeout` after
 * `CUSTOMER_SESSION_DEADLINE_MS`), the sign-out was not confirmed and part or
 * all of it may have happened. Calling `signOut()` again is safe. */
export class CustomerSignOutError extends Error {
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, options: { code?: string; status?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'CustomerSignOutError';
    this.code = options.code;
    this.status = options.status;
  }
}

/** The parts of `window.location` the store uses (injectable for tests). */
export type CustomerSessionLocation = Pick<Location, 'href' | 'assign' | 'reload'>;

export interface CreateCustomerSessionStoreOptions {
  /** Default: `window.location`, read when needed. */
  location?: () => CustomerSessionLocation;
}

export interface CustomerSessionStore {
  /** Starts the page's one session read. Every consumer may call it: a call
   * after the first does nothing (one read per page load), but warns when its
   * `showCustomerPrices` is another than the first's, which the page keeps. */
  configure(options: ConfigureCustomerSessionOptions): void;
  /** Asks the store again who is signed in, after an answer that was not this
   * customer's: the page reloads when they are gone. Does nothing where nobody
   * has prices of their own. */
  recheck(): void;
  /** Try again, after the read (`unknown`) or the check of a page that came
   * back (`customPrices` `failed`) got no answer. Otherwise does nothing. */
  retryRead(): void;
  /** Whether this page shows customers their own prices, as its first
   * configuration said. `undefined` until there is one. */
  getShowCustomerPrices(): boolean | undefined;
  getSnapshot(): CustomerSessionState;
  /** The pristine `pending` state, for SSR and the hydration render. */
  getServerSnapshot(): CustomerSessionState;
  subscribe(listener: () => void): () => void;
  /** The store's sign-in URL, returning to `returnTo` (default: the current
   * page) without its campaign parameters. Throws when `returnTo` is not an
   * http(s) URL on the page's own origin. */
  createSignInUrl(returnTo?: string): string;
  /** Visits the store's sign-in, returning to `returnTo` (default: the
   * current page). Throws, and visits nothing, as `createSignInUrl` does.
   * Allowed on a page that has signed out: it is the visitor leaving the page,
   * not a background request, and it is how the page's account link recovers. */
  signIn(returnTo?: string): void;
  /** Ends the sign-in on the store and moves the cart into the customer's
   * account (`POST /auth/logout` with the token of the cart the page uses: the
   * cart store's adapter keeps it, or, with no `CartRuntime` or an adapter the
   * kit did not make, it is under `tokenStorageKey`; one request, redirects not
   * followed, `CUSTOMER_SESSION_DEADLINE_MS` to answer in full). Cart changes
   * under way finish first, for three seconds at most, and the cart takes no new
   * one until the answer (`isSigningOut` in its state): show that the sign-out
   * is running while the call is pending.
   * A call while one is under way joins it. On the endpoint's own 2xx the page
   * has signed out: until it unloads it sends nothing further, applies nothing
   * still in flight and holds nothing of the customer (page-sign-out.ts), and
   * every session store on the page publishes `anonymous`. The cart token is
   * removed, unless the store answered `not_signed_in` to a first try: that
   * cart is the visitor's and stays. This
   * site's other open tabs that show a signed-in customer reload. Then the page
   * reloads (or goes to `redirectTo`), and the call resolves once that navigation has started. A
   * document the navigation does not replace (the target answers 204, or the
   * visitor stops it) works again after a reload, and is reloaded if it is
   * restored from the back-forward cache. Called again on such a page it sends
   * nothing and reloads or navigates again. On a 503, any other non-2xx, a
   * redirect, a network failure or no full answer in time: rejects with a
   * `CustomerSignOutError` and changes nothing on the page. Rejects, sending
   * nothing, for a `redirectTo` off this site. */
  signOut(options?: CustomerSignOutOptions): Promise<void>;
  /** Tests, or a host that must start over: forgets the configuration and the
   * read. A page that has signed out stays `anonymous` and reads nothing. */
  reset(): void;
}

const initialState: CustomerSessionState = { status: 'pending', customer: null };
const signedOutState: CustomerSessionState = { status: 'anonymous', customer: null };

/**
 * The URL a sign-in returns to: `returnTo` (default: the page itself)
 * resolved against the page, refused unless it is an http(s) URL on the page's
 * own origin, so a sign-in can never land the customer on another site. The
 * campaign parameters (`TOUCH_QUERY_PARAMS`: the UTM set and the ad click ids)
 * are removed, since on return they would read as a new touch and replace the
 * visitor's real one; the rest of the query and the fragment are kept. A
 * username and password in the URL are removed too.
 */
export function resolveSignInReturnTo(returnTo: string | undefined, pageUrl: string): string {
  const target = resolveOnPageOrigin(returnTo ?? pageUrl, pageUrl, 'Sign-in return_to');
  // Only touched when present: rewriting the query re-encodes the rest of it.
  for (const param of TOUCH_QUERY_PARAMS) {
    if (target.searchParams.has(param)) target.searchParams.delete(param);
  }
  return target.toString();
}

/** `url` resolved against the page; throws unless it is http(s) on the page's
 * own origin. Any username and password are removed. */
function resolveOnPageOrigin(url: string, pageUrl: string, what: string): URL {
  const page = new URL(pageUrl);
  let target: URL;
  try {
    target = new URL(url, page);
  } catch {
    throw new Error(`${what} is not a URL.`);
  }
  const isWeb = target.protocol === 'https:' || target.protocol === 'http:';
  if (!isWeb || target.origin !== page.origin) {
    throw new Error(`${what} must be on this site (${page.origin}).`);
  }
  // Userinfo is not part of the origin, so it passes the check above, and a
  // relative URL inherits the page's. Neither is ever sent on: a sign-in's
  // `return_to` would hand it to the store.
  target.username = '';
  target.password = '';
  return target;
}

/** The document a URL names: origin, path and query; the fragment, a bare
 * `#` included, is ignored. */
function documentKey(url: URL) {
  return url.origin + url.pathname + url.search;
}

function toSignOutError(error: unknown) {
  const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
  const hasStatus = typeof status === 'number';
  return new CustomerSignOutError(
    hasStatus
      ? `Sign-out failed: the store answered ${status}.`
      : code === 'redirected'
        ? 'Sign-out failed: the store redirected the sign-out.'
        : code === 'incomplete_answer'
          ? 'Sign-out failed: the store’s answer broke off.'
          : 'Sign-out failed: the store could not be reached.',
    {
      code: typeof code === 'string' ? code : undefined,
      status: hasStatus ? status : undefined,
      cause: error,
    },
  );
}

/** `POST /auth/logout`: resolves on the endpoint's own 2xx with what became of
 * the cart, otherwise rejects with a `CustomerSignOutError`. Its own client and
 * its own deadline, covering the request and the read of its body: nothing is
 * shared with the session read. */
async function endSignInOnStore(
  storefrontApi: StorefrontApiConfig,
  cartToken: string | undefined,
  fetcher?: typeof fetch,
): Promise<string | undefined> {
  const baseFetcher: typeof fetch = fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const controller = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    deadline = setTimeout(() => {
      reject(
        new CustomerSignOutError(
          `Sign-out failed: the store did not answer within ${CUSTOMER_SESSION_DEADLINE_MS} ms.`,
          { code: 'timeout' },
        ),
      );
      controller.abort();
    }, CUSTOMER_SESSION_DEADLINE_MS);
  });
  const client = createStorefrontAuthClient(storefrontApi, {
    fetcher: (input, init) => baseFetcher(input, { ...init, signal: controller.signal }),
  });
  try {
    return (await Promise.race([client.logout(cartToken), timedOut])).cart;
  } catch (error) {
    throw error instanceof CustomerSignOutError ? error : toSignOutError(error);
  } finally {
    clearTimeout(deadline);
  }
}

/** One sign-out of the page: the try is noted before it goes out, and its
 * answer touches only the page's cart token and the note of this try. */
async function signOutOfStore({ storefrontApi, fetcher }: ConfigureCustomerSessionOptions) {
  const storage = cartTokenStorageForSignOut(
    createLocalStorageCartTokenStorage(storefrontApi.tokenStorageKey),
  );
  const sentToken = readCartTokenForSignOut(storage);
  const isRetry = noteSignOutTry(sentToken);
  let cart: string | undefined;
  try {
    cart = await endSignInOnStore(storefrontApi, sentToken, fetcher);
  } catch (error) {
    if (error instanceof CustomerSignOutError && isRefusal(error.status)) {
      forgetSignOutTry(sentToken);
    }
    throw error;
  }
  // The sign-in is over. From this moment until the document unloads, the page
  // sends nothing further, applies nothing still in flight, writes no cart
  // token and holds nothing of the customer (page-sign-out.ts).
  markPageSignedOut();
  forgetSignOutTry(sentToken);
  if (endsSentCart(cart, isRetry)) endCartTokenForSignOut(storage);
  // After the token is gone, so that a tab that reloads now finds none.
  tellOtherTabsSignedOut();
}

export function createCustomerSessionStore(
  options: CreateCustomerSessionStoreOptions = {},
): CustomerSessionStore {
  const getLocation = options.location ?? (() => window.location);
  let state = initialState;
  let config: ConfigureCustomerSessionOptions | null = null;
  // Advances at reset() and when a pending read is asked again, so a read begun
  // before it publishes nothing. (A read
  // still in flight at a sign-out is stopped by the page-wide fact instead.)
  let generation = 0;
  // The sign-out under way: a second press joins it.
  let signingOut: Promise<void> | null = null;
  let isWatching = false;
  // The setting, from the first configuration. Without it nobody hears of the
  // winery's switch.
  let showCustomerPrices: boolean | undefined;
  let hasWarned = false;
  // How often the page was left or hidden.
  let absences = 0;
  const listeners = new Set<() => void>();

  // Every subscriber hears every publication: one that throws is reported to
  // the page's error handling (rethrown in a microtask) and stops neither the
  // others nor the caller (a sign-out still reloads or navigates).
  function publish(next: CustomerSessionState) {
    state = next;
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  }

  // A sign-out through any session store on this page, this one or another,
  // signs the page out for all of them: each publishes `anonymous` at that
  // moment (page-sign-out.ts tells every instance).
  onPageSignedOut(() => {
    if (state !== signedOutState) publish(signedOutState);
  });

  function stateOf(view: CustomerSessionView): CustomerSessionState {
    if (view.status !== 'authenticated') return { status: 'anonymous', customer: null };
    const { status, customer, customPricesEnabled } = view;
    const showsOwn = showCustomerPrices && customPricesEnabled;
    return { status, customer, ...(showsOwn ? { customPrices: 'on' } : {}) };
  }

  function warnOfOtherSetting() {
    if (hasWarned) return;
    hasWarned = true;
    console.warn(
      `[storefront] showCustomerPrices is ${showCustomerPrices} for this page, as the first island said, but another island says otherwise and is not followed. Give all islands the same storefrontApi.`,
    );
  }

  function requireConfig(action: string) {
    if (!config) throw new Error(`customerSessionStore: configure() must run before ${action}.`);
    return config;
  }

  /** `GET /auth/session`, answered within the deadline or rejected. */
  function askStore({ storefrontApi, fetcher }: ConfigureCustomerSessionOptions) {
    const baseFetcher: typeof fetch = fetcher ?? ((input, init) => globalThis.fetch(input, init));
    const controller = new AbortController();
    // The read's own client: its requests (the read, and today's platform's
    // renew-and-retry) stop at the deadline. Nothing else shares this signal.
    const client = createStorefrontAuthClient(storefrontApi, {
      fetcher: (input, init) => baseFetcher(input, { ...init, signal: controller.signal }),
    });
    return new Promise<CustomerSessionView>((resolve, reject) => {
      const deadline = setTimeout(() => {
        reject(new Error(`Customer session read exceeded ${CUSTOMER_SESSION_DEADLINE_MS} ms.`));
        controller.abort();
      }, CUSTOMER_SESSION_DEADLINE_MS);
      client
        .getSession()
        .then(resolve, reject)
        .finally(() => clearTimeout(deadline));
    });
  }

  const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

  /** Starts with a request. What it returns says whether the page was seen from
   * then until now: only then does an answer show the customer's own prices.
   * Somebody else may have signed in while it was away. */
  function watchPage() {
    const before = isHidden() ? null : absences;
    return () => before === absences;
  }

  function read(active: ConfigureCustomerSessionOptions) {
    // A page that has signed out reads nothing: its session is `anonymous`.
    if (hasPageSignedOut()) {
      if (state.status !== 'anonymous') publish(signedOutState);
      return;
    }
    const readGeneration = generation;
    const wasSeen = watchPage();
    // Answered after a reset, or after this page signed out: not applied.
    const isStale = () => readGeneration !== generation || hasPageSignedOut();
    askStore(active).then(
      (view) => {
        if (isStale()) return;
        const next = stateOf(view);
        if (!next.customPrices || wasSeen()) publish(next);
        else {
          publish({ ...next, customPrices: 'away' });
          checkCustomer();
        }
      },
      // A failed request, an error answer, or a 401 the renewal did not cure:
      // none of them is the store saying "anonymous".
      (error: unknown) => {
        if (isStale()) return;
        // Never silent: a signed-in customer shown as signed out needs the
        // breadcrumb.
        console.error(
          '[storefront] customer session read failed: the sign-in is unknown and the visitor is shown signed out.',
          error,
        );
        publish({ status: 'unknown', customer: null });
      },
    );
  }

  const pageSession: PageSession = {
    getStatus: () => state.status,
    readAgain() {
      if (!config) return;
      generation += 1;
      read(config);
    },
    reload: () => getLocation().reload(),
  };

  // A page that comes back holds what it held when it was left. From the
  // back-forward cache it reloads when it has signed out, or when the customer it
  // shows is no longer the one signed in (a sign-out on the store, for one).
  // Where the customer may have prices of their own, a page that was only hidden
  // checks too, and shows none of them from the moment it is left or hidden.
  function watchForReturn() {
    if (isWatching || typeof window === 'undefined') return;
    isWatching = true;
    window.addEventListener('pagehide', hideCustomPrices);
    document.addEventListener('visibilitychange', () => {
      if (isHidden()) hideCustomPrices();
      else if (state.customPrices) checkCustomer();
    });
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      if (hasPageSignedOut()) getLocation().reload();
      else if (state.status === 'authenticated') checkCustomer();
    });
  }

  function hideCustomPrices() {
    absences += 1;
    if (!state.customPrices || state.status !== 'authenticated') return;
    publish({ ...state, customPrices: 'away' });
  }

  /** Reloads the page unless the customer it shows is still signed in. */
  function checkCustomer() {
    if (!config || state.customPrices === 'checking') return;
    // Still hidden: it is asked once the page is seen.
    if (state.customPrices && isHidden()) return;
    const checkGeneration = generation;
    const wasSeen = watchPage();
    const { customer, customPrices } = state;
    // Away meanwhile: the return has started a check of its own.
    const isStale = () =>
      checkGeneration !== generation || hasPageSignedOut() || Boolean(customPrices && !wasSeen());
    if (customPrices) publish({ ...state, customPrices: 'checking' });
    askStore(config).then(
      (view) => {
        if (isStale()) return;
        const next = stateOf(view);
        const isSame = next.customer?.id === customer?.id;
        const isSwitched = Boolean(next.customPrices) !== Boolean(customPrices);
        if (!isSame || isSwitched) getLocation().reload();
        else if (customPrices) publish(next);
      },
      // No answer is not a sign-out: the page stays, without the prices.
      () => {
        if (customPrices && !isStale()) publish({ ...state, customPrices: 'failed' });
      },
    );
  }

  function createSignInUrl(returnTo?: string) {
    const { storefrontApi, fetcher } = requireConfig('a sign-in');
    const target = resolveSignInReturnTo(returnTo, getLocation().href);
    return createStorefrontAuthClient(storefrontApi, { fetcher }).createLoginUrl(target);
  }

  return {
    configure(next) {
      const setting = next.storefrontApi.showCustomerPrices ?? false;
      if (config) {
        if (setting !== showCustomerPrices) warnOfOtherSetting();
        return;
      }
      config = next;
      showCustomerPrices = setting;
      // Cards that started before hear of it. Without it nothing changes for them.
      if (setting) publish(state);
      hearOtherTabs(pageSession);
      watchForReturn();
      read(next);
    },

    recheck() {
      if (state.customPrices) checkCustomer();
    },

    retryRead() {
      if (state.customPrices === 'failed') checkCustomer();
      if (state.status !== 'unknown' || state.customPrices) return;
      publish({ ...state, customPrices: 'checking' });
      pageSession.readAgain();
    },

    getShowCustomerPrices: () => showCustomerPrices,

    getSnapshot() {
      return state;
    },

    getServerSnapshot() {
      return initialState;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    createSignInUrl,

    signIn(returnTo) {
      getLocation().assign(createSignInUrl(returnTo));
    },

    async signOut(signOutOptions = {}) {
      const active = requireConfig('a sign-out');
      // Validated before the store is asked, so a `redirectTo` off this site
      // is refused with nothing changed.
      const location = getLocation();
      const target =
        signOutOptions.redirectTo === undefined
          ? null
          : resolveOnPageOrigin(signOutOptions.redirectTo, location.href, 'Sign-out redirectTo');
      // A page that has already signed out sends nothing: the sign-in is over,
      // so it only does again what that sign-out did on this page.
      if (!hasPageSignedOut()) {
        const isJoining = signingOut !== null;
        signingOut ??= signOutWithCartClosed(() => signOutOfStore(active)).finally(() => {
          signingOut = null;
        });
        await signingOut;
        // The call it joined reloads or navigates.
        if (isJoining) return;
      }
      // Where to is decided now, against the page's URL at this moment: the
      // current page is reloaded, and a target that is this document (only the
      // fragment may differ) is gone to and then reloaded, never left standing.
      if (target === null) {
        location.reload();
        return;
      }
      const page = new URL(location.href);
      location.assign(target.href);
      if (documentKey(target) === documentKey(page)) location.reload();
    },

    reset() {
      stopHearingOtherTabs(pageSession);
      config = null;
      generation += 1;
      showCustomerPrices = undefined;
      hasWarned = false;
      publish(hasPageSignedOut() ? signedOutState : initialState);
    },
  };
}

/** The page's shared session. Every kit consumer reads this one instance. */
export const customerSessionStore = createCustomerSessionStore();
