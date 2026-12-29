import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCartTokenSignOutForTests } from '../cart/cart-token-sign-out.js';
import {
  type CartTokenStorage,
  createLocalStorageCartTokenStorage,
  createStorefrontApiCartAdapter,
} from '../cart/storefront-api-cart-adapter.js';
import {
  CUSTOMER_SESSION_DEADLINE_MS,
  type CustomerSessionLocation,
  CustomerSignOutError,
  createCustomerSessionStore,
  resolveSignInReturnTo,
} from './customer-session-store.js';

const STORE = { baseUrl: 'https://store.example.com/api/public/v1', publishableKey: 'pk_test' };
const PAGE = 'https://www.example.com/wines/2023-cabernet?ref=nav';
const TOKEN_KEY = 'wine_turbo_public_cart_token';

type Route = (init: RequestInit) => Response | Promise<Response>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

/** What a browser's fetch gives for a redirect under `redirect: 'manual'`. */
function opaqueRedirect() {
  return {
    type: 'opaqueredirect',
    status: 0,
    ok: false,
    headers: new Headers(),
    text: async () => '',
  } as unknown as Response;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** A fake store API: one handler per `METHOD path` under the API base. */
function fakeApi(routes: Record<string, Route>) {
  const calls: { key: string; init: RequestInit }[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${String(input).replace(STORE.baseUrl, '')}`;
    calls.push({ key, init });
    const route = routes[key];
    if (!route) throw new Error(`unexpected request: ${key}`);
    return route(init);
  }) as unknown as typeof fetch;
  return { fetcher, calls, count: (key: string) => calls.filter((c) => c.key === key).length };
}

/** A page location that records what the store did to it, and what the cart
 * token was at that moment. */
function fakeLocation(href = PAGE) {
  const events: { action: 'reload' | 'assign'; url?: string; tokenAtThatMoment: string | null }[] =
    [];
  const location: CustomerSessionLocation = {
    href,
    assign: vi.fn((url: string | URL) => {
      events.push({
        action: 'assign',
        url: String(url),
        tokenAtThatMoment: window.localStorage.getItem(TOKEN_KEY),
      });
    }),
    reload: vi.fn(() => {
      events.push({ action: 'reload', tokenAtThatMoment: window.localStorage.getItem(TOKEN_KEY) });
    }),
  };
  return { location, events };
}

const SIGNED_IN = { status: 'authenticated', customer: { id: 'cus_1', firstName: 'Ada' } };

function waitForStatus(store: ReturnType<typeof createCustomerSessionStore>) {
  return vi.waitFor(() => {
    const { status } = store.getSnapshot();
    if (status === 'pending') throw new Error('still pending');
    return status;
  });
}

function memoryStorage(token: string | null = null): CartTokenStorage {
  let value = token;
  return {
    getCartToken: () => value,
    setCartToken: (next) => {
      value = next;
    },
    clearCartToken: () => {
      value = null;
    },
  };
}

/** Errors rethrown in a microtask, caught here instead of reaching the test
 * runner as unhandled errors. Every microtask still runs. */
function captureMicrotaskThrows() {
  const rethrown: unknown[] = [];
  const queue = globalThis.queueMicrotask.bind(globalThis);
  vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((task) =>
    queue(() => {
      try {
        task();
      } catch (error) {
        rethrown.push(error);
      }
    }),
  );
  return rethrown;
}

/** A page signed in on the store whose sign-out has just succeeded; the
 * navigation did nothing, so the document stays. */
async function signedOutPage() {
  const api = fakeApi({
    'GET /auth/session': () => json(SIGNED_IN),
    'POST /auth/logout': () => new Response(null, { status: 200 }),
  });
  const page = fakeLocation();
  const store = createCustomerSessionStore({ location: () => page.location });
  store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
  await store.signOut({ redirectTo: '/goodbye' });
  return { api, page, store };
}

/** The `pageshow` listeners a sign-out registered on the test window. */
let pageshowListeners: EventListenerOrEventListenerObject[] = [];

function firePageshow(persisted: boolean) {
  const event = new Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: persisted });
  window.dispatchEvent(event);
}

/** A cart-token write still lands: the sign-out guard is not latched. */
async function expectTokenWritesLand() {
  window.localStorage.removeItem(TOKEN_KEY);
  const adapter = createStorefrontApiCartAdapter({
    ...STORE,
    fetcher: fakeApi({
      'POST /carts': () => json({ cartToken: 'new-cart-token', draftId: 'draft_2' }),
      'POST /carts/current/items': () => json({}),
      'GET /carts/current': () => json({ id: 'draft_2', items: [] }),
    }).fetcher,
  });
  await adapter.addItem({ productId: 'prod', purchaseOptionId: 'var_1' });
  expect(window.localStorage.getItem(TOKEN_KEY)).toBe('new-cart-token');
}

beforeEach(() => {
  window.localStorage.clear();
  resetCartTokenSignOutForTests();
  const addEventListener = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
    if (type === 'pageshow' && listener) pageshowListeners.push(listener);
    addEventListener(type, listener, options);
  });
});

afterEach(() => {
  for (const listener of pageshowListeners) window.removeEventListener('pageshow', listener);
  pageshowListeners = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('customerSessionStore: one read per page load', () => {
  it('reads the session once however many consumers configure it', async () => {
    const api = fakeApi({ 'GET /auth/session': () => json(SIGNED_IN) });
    const store = createCustomerSessionStore();

    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    store.configure({ storefrontApi: { ...STORE }, fetcher: api.fetcher });
    store.configure({ storefrontApi: { ...STORE }, fetcher: api.fetcher });

    expect(await waitForStatus(store)).toBe('authenticated');
    expect(api.count('GET /auth/session')).toBe(1);
    expect(store.getSnapshot().customer).toEqual({ id: 'cus_1', firstName: 'Ada' });
  });

  it('sends the read with the sign-in cookies and the publishable key', async () => {
    const api = fakeApi({ 'GET /auth/session': () => json({ status: 'anonymous' }) });
    const store = createCustomerSessionStore();

    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    expect(await waitForStatus(store)).toBe('anonymous');

    const { init } = api.calls[0];
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).get('X-Publishable-Key')).toBe('pk_test');
  });

  it('is pending until the read ends; the server snapshot stays pending', async () => {
    const api = fakeApi({ 'GET /auth/session': () => json({ status: 'anonymous' }) });
    const store = createCustomerSessionStore();

    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    expect(store.getSnapshot().status).toBe('pending');

    await waitForStatus(store);
    expect(store.getServerSnapshot().status).toBe('pending');
  });

  it('keeps today’s renew-and-retry on an expired sign-in', async () => {
    let renewed = false;
    const api = fakeApi({
      'GET /auth/session': () =>
        renewed ? json(SIGNED_IN) : json({ error: 'token_expired' }, 401),
      'POST /auth/refresh': () => {
        renewed = true;
        return json({});
      },
    });
    const store = createCustomerSessionStore();

    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

    expect(await waitForStatus(store)).toBe('authenticated');
    expect(api.count('GET /auth/session')).toBe(2);
  });
});

describe('customerSessionStore: a read with no answer is unknown, and changes nothing', () => {
  it('a failed request is unknown, logged, and touches no storage', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    window.localStorage.setItem(TOKEN_KEY, 'cart-token');
    const api = fakeApi({
      'GET /auth/session': () => {
        throw new TypeError('network down');
      },
    });
    const store = createCustomerSessionStore();

    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

    expect(await waitForStatus(store)).toBe('unknown');
    expect(store.getSnapshot().customer).toBeNull();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('session read failed'),
      expect.any(Error),
    );
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('cart-token');
    expect(window.localStorage.length).toBe(1);
  });

  it('an error answer, and a 401 the renewal did not cure, are unknown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const routes of [
      { 'GET /auth/session': () => json({ message: 'boom' }, 503) },
      {
        'GET /auth/session': () => json({ error: 'token_expired' }, 401),
        'POST /auth/refresh': () => json({}),
      },
      {
        'GET /auth/session': () => json({ error: 'token_expired' }, 401),
        'POST /auth/refresh': () => json({ error: 'invalid_refresh_token' }, 401),
      },
    ] as Record<string, Route>[]) {
      const store = createCustomerSessionStore();
      store.configure({ storefrontApi: STORE, fetcher: fakeApi(routes).fetcher });
      expect(await waitForStatus(store)).toBe('unknown');
    }
  });

  it('a read past the deadline is unknown and aborted, its late answer ignored, storage untouched', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    window.localStorage.setItem(TOKEN_KEY, 'cart-token');
    let signal: AbortSignal | undefined;
    const held = deferred<Response>();
    const api = fakeApi({
      'GET /auth/session': (init) => {
        signal = init.signal ?? undefined;
        return held.promise;
      },
    });
    const store = createCustomerSessionStore();

    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    await vi.advanceTimersByTimeAsync(CUSTOMER_SESSION_DEADLINE_MS - 1);
    expect(store.getSnapshot().status).toBe('pending');

    await vi.advanceTimersByTimeAsync(1);
    expect(store.getSnapshot().status).toBe('unknown');
    expect(signal?.aborted).toBe(true);

    held.resolve(json(SIGNED_IN));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getSnapshot().status).toBe('unknown');
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('cart-token');
  });
});

describe('customerSessionStore: sign out, then reload', () => {
  it('on a 2xx with an empty body: removes the cart token, then reloads the page', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      // An older store: 200 on success, with no body to depend on.
      'POST /auth/logout': () => new Response(null, { status: 200 }),
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

    await store.signOut();

    expect(api.count('POST /auth/logout')).toBe(1);
    expect(api.calls.find((call) => call.key === 'POST /auth/logout')?.init.credentials).toBe(
      'include',
    );
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
    // In that order: the token was already gone when the page reloaded.
    expect(page.events).toEqual([{ action: 'reload', tokenAtThatMoment: null }]);
    expect(page.location.assign).not.toHaveBeenCalled();
  });

  it('goes to the given URL instead of reloading, after the token is removed', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': () => new Response(null, { status: 204 }),
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

    await store.signOut({ redirectTo: '/goodbye' });

    expect(page.events).toEqual([
      { action: 'assign', url: 'https://www.example.com/goodbye', tokenAtThatMoment: null },
    ]);
    expect(page.location.reload).not.toHaveBeenCalled();
  });

  it('a redirect to this document (a fragment at most differs) goes there, then reloads', async () => {
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': () => new Response(null, { status: 200 }),
    });
    for (const [redirectTo, url] of [
      ['#signed-out', `${PAGE}#signed-out`],
      // A bare `#`: its URL's `hash` is empty, the document is still this one.
      ['#', `${PAGE}#`],
      [PAGE, PAGE],
    ] as const) {
      const page = fakeLocation();
      const store = createCustomerSessionStore({ location: () => page.location });
      store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

      await store.signOut({ redirectTo });

      expect(page.events, redirectTo).toEqual([
        { action: 'assign', url, tokenAtThatMoment: null },
        { action: 'reload', tokenAtThatMoment: null },
      ]);
    }
  });

  it('a redirectTo with a username or password goes there without them', async () => {
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': () => new Response(null, { status: 200 }),
    });
    for (const [href, redirectTo] of [
      [PAGE, 'https://ada:secret@www.example.com/goodbye'],
      // A relative redirectTo inherits the page's userinfo.
      ['https://ada:secret@www.example.com/wines/2023-cabernet', '/goodbye'],
    ]) {
      const page = fakeLocation(href);
      const store = createCustomerSessionStore({ location: () => page.location });
      store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

      await store.signOut({ redirectTo });

      expect(page.events, redirectTo).toEqual([
        { action: 'assign', url: 'https://www.example.com/goodbye', tokenAtThatMoment: null },
      ]);
    }
  });

  it('with no redirectTo, reloads the page as it is when the sign-out succeeds', async () => {
    const logout = deferred<Response>();
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': () => logout.promise,
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

    const signOut = store.signOut();
    await vi.waitFor(() => expect(api.count('POST /auth/logout')).toBe(1));
    // The page changes its query while the sign-out is pending
    // (`history.replaceState`): the reload keeps that URL; nothing is assigned.
    page.location.href = `${PAGE}&tab=reviews`;
    logout.resolve(new Response(null, { status: 200 }));
    await signOut;

    expect(page.events).toEqual([{ action: 'reload', tokenAtThatMoment: null }]);
  });

  it('a redirected sign-out (an opaque redirect, status 0) fails with code `redirected`', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': () => opaqueRedirect(),
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

    const failure = await store.signOut().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(CustomerSignOutError);
    expect(failure).toMatchObject({ code: 'redirected', status: undefined });
    expect((failure as Error).message).toContain('redirected the sign-out');
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('members-cart-token');
    expect(page.events).toEqual([]);
  });

  it('refuses a redirectTo off this site before anything is sent', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': () => new Response(null, { status: 200 }),
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

    for (const elsewhere of ['https://evil.example/', '//evil.example/', 'javascript:alert(1)']) {
      await expect(store.signOut({ redirectTo: elsewhere }), elsewhere).rejects.toThrow(
        /this site/,
      );
    }
    expect(api.count('POST /auth/logout')).toBe(0);
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('members-cart-token');
    expect(page.events).toEqual([]);
  });

  it('removes the token under the storefront’s own key, on a page with no cart, and no other', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'other-storefront-token');
    window.localStorage.setItem('example_cart_token', 'members-cart-token');
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': () => new Response(null, { status: 200 }),
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({
      storefrontApi: { ...STORE, tokenStorageKey: 'example_cart_token' },
      fetcher: api.fetcher,
    });

    await store.signOut();

    expect(window.localStorage.getItem('example_cart_token')).toBeNull();
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('other-storefront-token');
  });

  it('sends one sign-out, redirects not followed, and never renews', async () => {
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/refresh': () => json({}),
      'POST /auth/logout': () => json({ error: 'token_expired' }, 401),
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    await waitForStatus(store);

    await expect(store.signOut()).rejects.toBeInstanceOf(CustomerSignOutError);

    expect(api.count('POST /auth/logout')).toBe(1);
    expect(api.count('POST /auth/refresh')).toBe(0);
    expect(api.calls.find((call) => call.key === 'POST /auth/logout')?.init.redirect).toBe(
      'manual',
    );
    expect(page.events).toEqual([]);
  });

  it('on a 503: rejects with the typed error; token, session state and page untouched', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': () => json({ error: 'sign_out_unavailable' }, 503),
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    await waitForStatus(store);
    const before = store.getSnapshot();
    const listener = vi.fn();
    store.subscribe(listener);

    const failure = await store.signOut().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(CustomerSignOutError);
    expect(failure).toMatchObject({ status: 503, code: 'sign_out_unavailable' });
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('members-cart-token');
    expect(store.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(page.events).toEqual([]);
  });

  it('rejects with the typed error on any other refusal, a redirect or no answer, changing nothing', async () => {
    for (const logout of [
      () => json({ message: 'nope' }, 500),
      () => json({ error: 'forbidden' }, 403),
      // Not followed (`redirect: 'manual'`): a redirect is not the endpoint's 2xx.
      () => opaqueRedirect(),
      () => {
        throw new TypeError('network down');
      },
    ] as Route[]) {
      window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
      const page = fakeLocation();
      const store = createCustomerSessionStore({ location: () => page.location });
      store.configure({
        storefrontApi: STORE,
        fetcher: fakeApi({
          'GET /auth/session': () => json(SIGNED_IN),
          'POST /auth/logout': logout,
        }).fetcher,
      });

      await expect(store.signOut()).rejects.toBeInstanceOf(CustomerSignOutError);
      expect(window.localStorage.getItem(TOKEN_KEY)).toBe('members-cart-token');
      expect(page.events).toEqual([]);

      // The write guard is not latched: a cart-token write still lands.
      window.localStorage.removeItem(TOKEN_KEY);
      const adapter = createStorefrontApiCartAdapter({
        ...STORE,
        fetcher: fakeApi({
          'POST /carts': () => json({ cartToken: 'new-cart-token', draftId: 'draft_2' }),
          'POST /carts/current/items': () => json({}),
          'GET /carts/current': () => json({ id: 'draft_2', items: [] }),
        }).fetcher,
      });
      await adapter.addItem({ productId: 'prod', purchaseOptionId: 'var_1' });
      expect(window.localStorage.getItem(TOKEN_KEY)).toBe('new-cart-token');
    }
  });

  it('a token write attempted after the 2xx and before unload is dropped (held POST /carts)', async () => {
    // The real adapter on real storage: an add with no saved token creates a
    // cart, and that creation is held until after the sign-out.
    const createCart = deferred<Response>();
    const cartApi = fakeApi({
      'POST /carts': () => createCart.promise,
      'POST /carts/current/items': () => json({}),
      'GET /carts/current': () => json({ id: 'draft_1', items: [] }),
    });
    const adapter = createStorefrontApiCartAdapter({ ...STORE, fetcher: cartApi.fetcher });
    const add = adapter.addItem({ productId: 'prod', purchaseOptionId: 'var_1' });
    await vi.waitFor(() => expect(cartApi.count('POST /carts')).toBe(1));

    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({
      storefrontApi: STORE,
      fetcher: fakeApi({
        'GET /auth/session': () => json(SIGNED_IN),
        'POST /auth/logout': () => new Response(null, { status: 200 }),
      }).fetcher,
    });
    await store.signOut();
    expect(page.events).toEqual([{ action: 'reload', tokenAtThatMoment: null }]);

    createCart.resolve(json({ cartToken: 'members-cart-token', draftId: 'draft_1' }));
    // The page has signed out: the add settles without sending its next step.
    await expect(add).rejects.toMatchObject({ code: 'signed_out' });

    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('a token write before any sign-out is kept (the guard drops only late writes)', async () => {
    const cartApi = fakeApi({
      'POST /carts': () => json({ cartToken: 'cart-token', draftId: 'draft_1' }),
      'POST /carts/current/items': () => json({}),
      'GET /carts/current': () => json({ id: 'draft_1', items: [] }),
    });
    const adapter = createStorefrontApiCartAdapter({ ...STORE, fetcher: cartApi.fetcher });

    await adapter.addItem({ productId: 'prod', purchaseOptionId: 'var_1' });

    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('cart-token');
  });
});

describe('customerSessionStore: a cart adapter’s own tokenStorage', () => {
  function sessionStorageBacked(key: string): CartTokenStorage {
    return {
      getCartToken: () => window.sessionStorage.getItem(key),
      setCartToken: (token) => window.sessionStorage.setItem(key, token),
      clearCartToken: () => window.sessionStorage.removeItem(key),
    };
  }

  const kinds = [
    ['in memory', () => [memoryStorage(), memoryStorage()]],
    [
      'backed by sessionStorage',
      () => [sessionStorageBacked('example_cart_a'), sessionStorageBacked('example_cart_b')],
    ],
  ] as const;

  beforeEach(() => {
    window.sessionStorage.clear();
  });

  function signedInStore(logout: Route) {
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({
      storefrontApi: STORE,
      fetcher: fakeApi({ 'GET /auth/session': () => json(SIGNED_IN), 'POST /auth/logout': logout })
        .fetcher,
    });
    return { page, store };
  }

  for (const [kind, make] of kinds) {
    it(`a successful sign-out removes the token from a tokenStorage ${kind}, and a late write stays out`, async () => {
      const [saved, empty] = make();
      // A cart adapter whose storage holds the member's token.
      saved.setCartToken('members-cart-token');
      createStorefrontApiCartAdapter({
        ...STORE,
        tokenStorage: saved,
        fetcher: fakeApi({}).fetcher,
      });
      // Another whose cart creation is in flight when the sign-out lands.
      const createCart = deferred<Response>();
      const cartApi = fakeApi({
        'POST /carts': () => createCart.promise,
        'POST /carts/current/items': () => json({}),
        'GET /carts/current': () => json({ id: 'draft_1', items: [] }),
      });
      const adapter = createStorefrontApiCartAdapter({
        ...STORE,
        tokenStorage: empty,
        fetcher: cartApi.fetcher,
      });
      const add = adapter.addItem({ productId: 'prod', purchaseOptionId: 'var_1' });
      await vi.waitFor(() => expect(cartApi.count('POST /carts')).toBe(1));

      const { page, store } = signedInStore(() => new Response(null, { status: 200 }));
      await store.signOut();
      expect(page.events.map((event) => event.action)).toEqual(['reload']);
      expect(saved.getCartToken()).toBeNull();

      createCart.resolve(json({ cartToken: 'late-cart-token', draftId: 'draft_1' }));
      await expect(add).rejects.toMatchObject({ code: 'signed_out' });
      expect(empty.getCartToken()).toBeNull();
      expect(saved.getCartToken()).toBeNull();
    });

    it(`a failed sign-out leaves the token in a tokenStorage ${kind}`, async () => {
      const [saved] = make();
      saved.setCartToken('members-cart-token');
      createStorefrontApiCartAdapter({
        ...STORE,
        tokenStorage: saved,
        fetcher: fakeApi({}).fetcher,
      });

      const { page, store } = signedInStore(() => json({ error: 'sign_out_unavailable' }, 503));
      await expect(store.signOut()).rejects.toBeInstanceOf(CustomerSignOutError);

      expect(saved.getCartToken()).toBe('members-cart-token');
      expect(page.events).toEqual([]);
    });
  }

  it('a tokenStorage that throws while clearing: the sign-out completes, the error is reported, the others are cleared', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    const failure = new Error('storage unavailable');
    const throwing: CartTokenStorage = {
      getCartToken: () => 'members-cart-token',
      setCartToken: () => undefined,
      clearCartToken: () => {
        throw failure;
      },
    };
    // Registered after the throwing one, so it is cleared only if the
    // sign-out carries on past the throw.
    const after = memoryStorage('members-cart-token');
    createStorefrontApiCartAdapter({
      ...STORE,
      tokenStorage: throwing,
      fetcher: fakeApi({}).fetcher,
    });
    createStorefrontApiCartAdapter({ ...STORE, tokenStorage: after, fetcher: fakeApi({}).fetcher });

    const { page, store } = signedInStore(() => new Response(null, { status: 200 }));
    await expect(store.signOut()).resolves.toBeUndefined();

    expect(page.events).toEqual([{ action: 'reload', tokenAtThatMoment: null }]);
    expect(store.getSnapshot().status).toBe('anonymous');
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(after.getCartToken()).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('could not remove'), failure);
  });
});

describe('customerSessionStore: a document that outlives its own sign-out', () => {
  function signedInStore(logout: Route = () => new Response(null, { status: 200 })) {
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': logout,
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    return { api, page, store };
  }

  it('restored from the back-forward cache after a successful sign-out, it reloads', async () => {
    // The reload branch.
    const reloaded = signedInStore();
    await reloaded.store.signOut();
    // The redirect branch: the navigation away, then back restores this document.
    const redirected = signedInStore();
    await redirected.store.signOut({ redirectTo: '/goodbye' });
    expect(pageshowListeners).toHaveLength(2);

    firePageshow(true);

    expect(reloaded.page.events.map((event) => event.action)).toEqual(['reload', 'reload']);
    expect(redirected.page.events.map((event) => event.action)).toEqual(['assign', 'reload']);
  });

  it('a pageshow that is not a restore does not reload', async () => {
    const { page, store } = signedInStore();
    await store.signOut({ redirectTo: '/goodbye' });

    firePageshow(false);

    expect(page.events.map((event) => event.action)).toEqual(['assign']);
  });

  it('after a failed sign-out, a restored page that still shows the signed-in customer does not reload', async () => {
    for (const logout of [
      () => json({ error: 'sign_out_unavailable' }, 503),
      () => {
        throw new TypeError('network down');
      },
    ] as Route[]) {
      const { page, store } = signedInStore(logout);
      expect(await waitForStatus(store)).toBe('authenticated');
      await expect(store.signOut()).rejects.toBeInstanceOf(CustomerSignOutError);
      firePageshow(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(page.events).toEqual([]);
    }
  });

  it('publishes anonymous before it navigates, so a document that stays shows the visitor signed out', async () => {
    const { page, store } = signedInStore();
    expect(await waitForStatus(store)).toBe('authenticated');
    const seen: { status: string; navigatedYet: boolean }[] = [];
    store.subscribe(() => {
      seen.push({ status: store.getSnapshot().status, navigatedYet: page.events.length > 0 });
    });

    await store.signOut({ redirectTo: '/goodbye' });

    expect(seen).toEqual([{ status: 'anonymous', navigatedYet: false }]);
    expect(store.getSnapshot()).toEqual({ status: 'anonymous', customer: null });
    expect(page.events.map((event) => event.action)).toEqual(['assign']);
  });

  it('a subscriber that throws on anonymous stops nothing: the page reloads or navigates, and the error is rethrown', async () => {
    // Every microtask still runs; one that throws is caught here instead of
    // reaching the test runner as an unhandled error.
    const rethrown: unknown[] = [];
    const queue = globalThis.queueMicrotask.bind(globalThis);
    vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((task) =>
      queue(() => {
        try {
          task();
        } catch (error) {
          rethrown.push(error);
        }
      }),
    );
    for (const redirectTo of [undefined, '/goodbye']) {
      rethrown.length = 0;
      // Each case is its own page: one that has signed out reads nothing more.
      resetCartTokenSignOutForTests();
      const { page, store } = signedInStore();
      expect(await waitForStatus(store)).toBe('authenticated');
      const failure = new Error('a subscriber failed');
      store.subscribe(() => {
        if (store.getSnapshot().status === 'anonymous') throw failure;
      });
      const later = vi.fn();
      store.subscribe(later);

      await expect(
        store.signOut(redirectTo === undefined ? undefined : { redirectTo }),
      ).resolves.toBeUndefined();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(
        page.events.map((event) => event.action),
        redirectTo,
      ).toEqual(redirectTo === undefined ? ['reload'] : ['assign']);
      if (redirectTo === undefined) expect(page.location.reload).toHaveBeenCalledTimes(1);
      else expect(page.location.assign).toHaveBeenCalledWith('https://www.example.com/goodbye');
      expect(later).toHaveBeenCalledTimes(1);
      expect(rethrown).toEqual([failure]);
    }
  });

  it('a session read still in flight when the sign-out succeeds publishes nothing', async () => {
    const read = deferred<Response>();
    const api = fakeApi({
      'GET /auth/session': () => read.promise,
      'POST /auth/logout': () => new Response(null, { status: 200 }),
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });

    await store.signOut({ redirectTo: '/goodbye' });
    read.resolve(json(SIGNED_IN));
    await vi.waitFor(() => expect(api.count('GET /auth/session')).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(store.getSnapshot().status).toBe('anonymous');
  });
});

describe('customerSessionStore: every subscriber hears every publication', () => {
  it('a subscriber that throws on the initial read stops no later one, and is rethrown once', async () => {
    const rethrown = captureMicrotaskThrows();
    const read = deferred<Response>();
    const store = createCustomerSessionStore();
    const failure = new Error('a subscriber failed');
    const unsubscribe = store.subscribe(() => {
      throw failure;
    });
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getSnapshot().status));

    store.configure({
      storefrontApi: STORE,
      fetcher: fakeApi({ 'GET /auth/session': () => read.promise }).fetcher,
    });
    read.resolve(json(SIGNED_IN));
    expect(await waitForStatus(store)).toBe('authenticated');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(seen).toEqual(['authenticated']);
    expect(rethrown).toEqual([failure]);
    // This store hears a later test's sign-out too (every store on the page
    // does), where nothing would catch the rethrow.
    unsubscribe();
  });
});

describe('customerSessionStore: a page that has signed out sends nothing and applies nothing', () => {
  it('a session read started after the sign-out sends nothing and reads anonymous', async () => {
    const { api, store } = await signedOutPage();
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getSnapshot().status));

    // A host that starts over on this page, and another store on it.
    store.reset();
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    const other = createCustomerSessionStore();
    other.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(api.count('GET /auth/session')).toBe(1);
    expect(seen).not.toContain('pending');
    expect(store.getSnapshot()).toEqual({ status: 'anonymous', customer: null });
    expect(other.getSnapshot()).toEqual({ status: 'anonymous', customer: null });
  });

  it('a read in flight at the sign-out sends no renewal and publishes nothing', async () => {
    const read = deferred<Response>();
    const api = fakeApi({
      'GET /auth/session': () => read.promise,
      'POST /auth/refresh': () => json({}),
      'POST /auth/logout': () => new Response(null, { status: 200 }),
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    await store.signOut({ redirectTo: '/goodbye' });

    // Today's platform would renew this and read again.
    read.resolve(json({ error: 'token_expired' }, 401));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(api.count('POST /auth/refresh')).toBe(0);
    expect(api.count('GET /auth/session')).toBe(1);
    expect(store.getSnapshot().status).toBe('anonymous');
  });

  it('signOut() again sends nothing, and reloads or navigates again', async () => {
    const { api, page, store } = await signedOutPage();

    await expect(store.signOut()).resolves.toBeUndefined();

    expect(api.count('POST /auth/logout')).toBe(1);
    expect(page.events.map((event) => event.action)).toEqual(['assign', 'reload']);
    expect(store.getSnapshot().status).toBe('anonymous');
  });

  it('every cart adapter call after the sign-out rejects with signed_out and sends nothing', async () => {
    const cartApi = fakeApi({});
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    const adapter = createStorefrontApiCartAdapter({ ...STORE, fetcher: cartApi.fetcher });
    await signedOutPage();

    for (const call of [
      () => adapter.getCart(),
      () => adapter.getPromotions?.() ?? Promise.resolve(),
      () => adapter.addItem({ productId: 'prod', purchaseOptionId: 'var_1' }),
      () => adapter.updateItem('item_1', 2),
      () => adapter.removeItem('item_1'),
      () => adapter.createCheckout(),
    ]) {
      await expect(call()).rejects.toMatchObject({ name: 'CartRequestError', code: 'signed_out' });
    }
    expect(cartApi.calls).toEqual([]);
  });

  it('a cart call in flight at the sign-out sends nothing further: no next step, renewal or retry', async () => {
    const createCart = deferred<Response>();
    const read = deferred<Response>();
    const cartApi = fakeApi({
      'POST /carts': () => createCart.promise,
      'POST /carts/current/items': () => json({}),
      'GET /carts/current': () => read.promise,
      'POST /auth/refresh': () => json({}),
    });
    // An add with no saved token creates a cart first; a read with one.
    const adder = createStorefrontApiCartAdapter({
      ...STORE,
      tokenStorage: memoryStorage(),
      fetcher: cartApi.fetcher,
    });
    const reader = createStorefrontApiCartAdapter({
      ...STORE,
      tokenStorage: memoryStorage('members-cart-token'),
      fetcher: cartApi.fetcher,
    });
    const add = adder.addItem({ productId: 'prod', purchaseOptionId: 'var_1' }).catch((e) => e);
    const get = reader.getCart().catch((e) => e);
    await vi.waitFor(() => expect(cartApi.calls).toHaveLength(2));

    await signedOutPage();
    createCart.resolve(json({ cartToken: 'late-cart-token', draftId: 'draft_1' }));
    // Today's platform would renew this and retry it.
    read.resolve(json({ error: 'token_expired' }, 401));

    expect(await add).toMatchObject({ code: 'signed_out' });
    expect(await get).toMatchObject({ code: 'signed_out' });
    expect(cartApi.calls.map((call) => call.key).sort()).toEqual([
      'GET /carts/current',
      'POST /carts',
    ]);
  });

  it('a late 404 or rejected-token 401 to a cart read clears no token another tab saved after the sign-out', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const answer of [
      () => json({ error: 'cart_not_found' }, 404),
      () => json({ error: 'invalid_cart_token' }, 401),
    ]) {
      resetCartTokenSignOutForTests();
      window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
      const read = deferred<Response>();
      const cartApi = fakeApi({ 'GET /carts/current': () => read.promise });
      const adapter = createStorefrontApiCartAdapter({ ...STORE, fetcher: cartApi.fetcher });
      const get = adapter.getCart().catch((e) => e);
      await vi.waitFor(() => expect(cartApi.count('GET /carts/current')).toBe(1));

      await signedOutPage();
      expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
      // Another tab starts a new cart under the same key.
      window.localStorage.setItem(TOKEN_KEY, 'other-tab-cart-token');
      read.resolve(answer());

      expect(await get).toMatchObject({ code: 'signed_out' });
      expect(window.localStorage.getItem(TOKEN_KEY)).toBe('other-tab-cart-token');
      expect(cartApi.calls).toHaveLength(1);
    }
  });

  it('a late rejected-token 401 to a cart write touches no token storage, and mints no cart', async () => {
    let saved: string | null = 'members-cart-token';
    const storage = {
      getCartToken: vi.fn(() => saved),
      setCartToken: vi.fn((next: string) => {
        saved = next;
      }),
      clearCartToken: vi.fn(() => {
        saved = null;
      }),
    };
    const remove = deferred<Response>();
    const cartApi = fakeApi({ 'DELETE /carts/current/items/item_1': () => remove.promise });
    const adapter = createStorefrontApiCartAdapter({
      ...STORE,
      tokenStorage: storage,
      fetcher: cartApi.fetcher,
    });
    const pending = adapter.removeItem('item_1').catch((e) => e);
    await vi.waitFor(() => expect(cartApi.calls).toHaveLength(1));

    await signedOutPage();
    expect(saved).toBeNull();
    for (const method of Object.values(storage)) method.mockClear();
    // Another tab starts a new cart under the same key.
    saved = 'other-tab-cart-token';
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    remove.resolve(json({ error: 'invalid_cart_token' }, 401));

    expect(await pending).toMatchObject({ code: 'signed_out' });
    expect(saved).toBe('other-tab-cart-token');
    expect(storage.getCartToken).not.toHaveBeenCalled();
    expect(storage.setCartToken).not.toHaveBeenCalled();
    expect(storage.clearCartToken).not.toHaveBeenCalled();
    expect(cartApi.calls).toHaveLength(1);
  });

  it('the exported local storage helper writes no cart token after the sign-out', async () => {
    const storage = createLocalStorageCartTokenStorage();
    const ownKey = createLocalStorageCartTokenStorage('site_cart_token');
    storage.setCartToken('before-cart-token');
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('before-cart-token');

    await signedOutPage();
    storage.setCartToken('late-cart-token');
    ownKey.setCartToken('late-cart-token');

    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(window.localStorage.getItem('site_cart_token')).toBeNull();
    expect(storage.getCartToken()).toBeNull();
  });

  it('a sign-out through one session store signs every session store on the page out, and tells every subscriber', async () => {
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': () => new Response(null, { status: 200 }),
    });
    const page = fakeLocation();
    const shared = createCustomerSessionStore({ location: () => page.location });
    const own = createCustomerSessionStore({ location: () => page.location });
    shared.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    own.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    expect(await waitForStatus(shared)).toBe('authenticated');
    expect(await waitForStatus(own)).toBe('authenticated');
    const heard = { shared: [] as string[], own: [] as string[] };
    shared.subscribe(() => heard.shared.push(shared.getSnapshot().status));
    own.subscribe(() => heard.own.push(own.getSnapshot().status));

    await own.signOut({ redirectTo: '/goodbye' });

    expect(shared.getSnapshot()).toEqual({ status: 'anonymous', customer: null });
    expect(own.getSnapshot()).toEqual({ status: 'anonymous', customer: null });
    expect(heard).toEqual({ shared: ['anonymous'], own: ['anonymous'] });
    expect(api.count('POST /auth/logout')).toBe(1);
  });

  it('a cart answer that lands after the sign-out is not returned', async () => {
    const read = deferred<Response>();
    const cartApi = fakeApi({ 'GET /carts/current': () => read.promise });
    const adapter = createStorefrontApiCartAdapter({
      ...STORE,
      tokenStorage: memoryStorage('members-cart-token'),
      fetcher: cartApi.fetcher,
    });
    const get = adapter.getCart().catch((e) => e);
    await vi.waitFor(() => expect(cartApi.count('GET /carts/current')).toBe(1));

    await signedOutPage();
    read.resolve(json({ id: 'draft_1', items: [] }));

    expect(await get).toMatchObject({ code: 'signed_out' });
  });
});

describe('customerSessionStore: a sign-out has a deadline', () => {
  /** A signed-in page on fake timers, its session read already answered. */
  async function signedInStoreOnFakeTimers(logout: Route) {
    vi.useFakeTimers();
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    const api = fakeApi({
      'GET /auth/session': () => json(SIGNED_IN),
      'POST /auth/logout': logout,
    });
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({ storefrontApi: STORE, fetcher: api.fetcher });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getSnapshot().status).toBe('authenticated');
    return { api, page, store };
  }

  async function expectTimedOutWithNothingChanged(
    outcome: Promise<unknown>,
    page: ReturnType<typeof fakeLocation>,
    store: ReturnType<typeof createCustomerSessionStore>,
  ) {
    let settled = false;
    void outcome.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(CUSTOMER_SESSION_DEADLINE_MS - 1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const failure = await outcome;
    expect(failure).toBeInstanceOf(CustomerSignOutError);
    expect(failure).toMatchObject({ code: 'timeout', status: undefined });
    expect((failure as Error).message).toContain('did not answer');
    // Nothing on the page changed: token kept, no navigation, session as it
    // was, no guard latched.
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('members-cart-token');
    expect(page.events).toEqual([]);
    expect(store.getSnapshot().status).toBe('authenticated');
    await expectTokenWritesLand();
  }

  it('a request that never settles rejects with timeout at the deadline, and is aborted', async () => {
    let signal: AbortSignal | undefined;
    const { page, store } = await signedInStoreOnFakeTimers((init) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    });

    const outcome = store.signOut().then(
      () => 'resolved',
      (error: unknown) => error,
    );

    await expectTimedOutWithNothingChanged(outcome, page, store);
    expect(signal?.aborted).toBe(true);
  });

  it('an error body that never finishes rejects with timeout at the deadline', async () => {
    const { page, store } = await signedInStoreOnFakeTimers(
      () => new Response(new ReadableStream({ start() {} }), { status: 503 }),
    );

    const outcome = store.signOut().then(
      () => 'resolved',
      (error: unknown) => error,
    );

    await expectTimedOutWithNothingChanged(outcome, page, store);
  });

  it('a response just before the deadline succeeds, and the deadline is cleared', async () => {
    const logout = deferred<Response>();
    const { page, store } = await signedInStoreOnFakeTimers(() => logout.promise);

    const outcome = store.signOut().then(
      () => 'resolved',
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(CUSTOMER_SESSION_DEADLINE_MS - 1);
    logout.resolve(new Response(null, { status: 200 }));

    expect(await outcome).toBe('resolved');
    expect(page.events).toEqual([{ action: 'reload', tokenAtThatMoment: null }]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('sign in returns to the page it started from', () => {
  it('refuses a return_to that is not on the page’s own origin', () => {
    for (const elsewhere of [
      'https://evil.example/wines',
      '//evil.example/wines',
      '/\\evil.example/wines',
      'https://www.example.com.evil.example/',
      'https://www.example.com@evil.example/',
      'http://www.example.com/wines',
      'https://store.example.com/account',
      'javascript:alert(1)',
      'data:text/html,hi',
    ]) {
      expect(() => resolveSignInReturnTo(elsewhere, PAGE), elsewhere).toThrow(/this site/);
    }
  });

  it('accepts the page itself and any URL on its origin', () => {
    expect(resolveSignInReturnTo(undefined, PAGE)).toBe(PAGE);
    expect(resolveSignInReturnTo('/account?tab=orders', PAGE)).toBe(
      'https://www.example.com/account?tab=orders',
    );
  });

  it('strips the campaign parameters and keeps the rest of the query and the fragment', () => {
    const tagged =
      'https://www.example.com/wines/2023-cabernet?utm_source=ig&utm_medium=social&utm_campaign=fall&utm_term=t&utm_content=c&gclid=g1&gbraid=g2&wbraid=g3&msclkid=m&fbclid=f&ttclid=t2&ref=nav&color=red#notes';

    expect(resolveSignInReturnTo(undefined, tagged)).toBe(
      'https://www.example.com/wines/2023-cabernet?ref=nav&color=red#notes',
    );
    expect(resolveSignInReturnTo('/clubs?utm_source=email&tab=join#top', tagged)).toBe(
      'https://www.example.com/clubs?tab=join#top',
    );
  });

  it('never carries a username or password: they are removed, not refused', () => {
    const withUserinfo = 'https://ada:secret@www.example.com/wines/2023-cabernet?ref=nav#notes';

    // An explicit returnTo with userinfo.
    expect(resolveSignInReturnTo('https://ada:secret@www.example.com/account', PAGE)).toBe(
      'https://www.example.com/account',
    );
    expect(resolveSignInReturnTo('https://ada@www.example.com/account', PAGE)).toBe(
      'https://www.example.com/account',
    );
    // The page itself (the default) with userinfo.
    expect(resolveSignInReturnTo(undefined, withUserinfo)).toBe(
      'https://www.example.com/wines/2023-cabernet?ref=nav#notes',
    );
    // A relative returnTo inherits the page's userinfo; it is removed as well.
    expect(resolveSignInReturnTo('/clubs?tab=join', withUserinfo)).toBe(
      'https://www.example.com/clubs?tab=join',
    );
  });

  it('the store’s sign-in URL carries no userinfo from the page', () => {
    const page = fakeLocation('https://ada:secret@www.example.com/wines/2023-cabernet?ref=nav');
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({
      storefrontApi: STORE,
      fetcher: fakeApi({ 'GET /auth/session': () => json({ status: 'anonymous' }) }).fetcher,
    });

    store.signIn();

    const visited = String(vi.mocked(page.location.assign).mock.calls[0][0]);
    expect(new URL(visited).searchParams.get('return_to')).toBe(
      'https://www.example.com/wines/2023-cabernet?ref=nav',
    );
    expect(visited).not.toContain('ada');
    expect(visited).not.toContain('secret');
  });

  it('signIn visits the store’s sign-in with the current page as return_to', () => {
    const page = fakeLocation('https://www.example.com/wines/2023-cabernet?utm_source=ig&ref=nav');
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({
      storefrontApi: STORE,
      fetcher: fakeApi({ 'GET /auth/session': () => json({ status: 'anonymous' }) }).fetcher,
    });

    store.signIn();

    const visited = new URL(String(vi.mocked(page.location.assign).mock.calls[0][0]));
    expect(`${visited.origin}${visited.pathname}`).toBe(`${STORE.baseUrl}/auth/login`);
    expect(visited.searchParams.get('return_to')).toBe(
      'https://www.example.com/wines/2023-cabernet?ref=nav',
    );
    expect(visited.searchParams.get('key')).toBe('pk_test');
  });

  it('starts no sign-in for a return_to on another origin', () => {
    const page = fakeLocation();
    const store = createCustomerSessionStore({ location: () => page.location });
    store.configure({
      storefrontApi: STORE,
      fetcher: fakeApi({ 'GET /auth/session': () => json({ status: 'anonymous' }) }).fetcher,
    });

    expect(() => store.signIn('https://evil.example/')).toThrow(/this site/);
    expect(() => store.createSignInUrl('//evil.example/')).toThrow(/this site/);
    expect(page.location.assign).not.toHaveBeenCalled();
  });
});
