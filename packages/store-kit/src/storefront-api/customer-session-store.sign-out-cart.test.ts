// What a sign-out does with the cart token, the note of an unconfirmed try and
// the other open tabs, against a fake store API. The answers and what each
// means are the store's: "Sign out" in the developer guide "Signing in".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cartStore } from '../cart/cart-store.js';
import { resetCartTokenSignOutForTests } from '../cart/cart-token-sign-out.js';
import type { CartAdapter, CartLine, CartSnapshot } from '../cart/cart-types.js';
import { createStorefrontApiCartAdapter } from '../cart/storefront-api-cart-adapter.js';
import {
  CUSTOMER_SESSION_DEADLINE_MS,
  CustomerSignOutError,
  createCustomerSessionStore,
} from './customer-session-store.js';
import { resetOtherTabSignOutForTests } from './other-tab-sign-out.js';
import { hasPageSignedOut } from './page-sign-out.js';

const STORE = { baseUrl: 'https://store.example.com/api/public/v1', publishableKey: 'pk_test' };
const CART = 'wine_turbo_public_cart_token';
const NOTE = 'pg_sign_out_unconfirmed_v1';
const SIGNED_OUT = 'pg_signed_out_at_v1';
const ADA = { status: 'authenticated', customer: { id: 'cus_1', firstName: 'Ada' } };

type Answer = () => Response | Promise<Response>;

const said =
  (status: number, body: unknown): Answer =>
  () =>
    new Response(JSON.stringify(body), { status });
const cartIs = (cart: string) => said(200, { status: 'anonymous', cart });
const unavailable = said(503, { error: 'sign_out_unavailable' });

/** Listeners a page added to the shared test window, removed after each test. */
const added: [string, EventListenerOrEventListenerObject][] = [];

/** One page load: its own session store, on the browser's one local storage. */
async function openPage(options: { tokenStorageKey?: string; session?: unknown } = {}) {
  resetCartTokenSignOutForTests();
  resetOtherTabSignOutForTests();
  const answers: Answer[] = [];
  const logouts: RequestInit[] = [];
  const { session = ADA, ...storefrontApi } = options;
  const page = { session, sessionReads: 0 };
  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (String(input).endsWith('/auth/session')) {
      page.sessionReads += 1;
      return new Response(JSON.stringify(page.session));
    }
    logouts.push(init);
    const answer = answers.shift();
    if (!answer) throw new Error('unexpected sign-out');
    return answer();
  }) as typeof fetch;
  const reload = vi.fn();
  const store = createCustomerSessionStore({
    location: () => ({ href: 'https://www.example.com/wines', assign: vi.fn(), reload }),
  });
  store.configure({ storefrontApi: { ...STORE, ...storefrontApi }, fetcher });
  await vi.waitFor(() => expect(store.getSnapshot().status).not.toBe('pending'));
  const press = (answer: Answer) => {
    answers.push(answer);
    return store.signOut();
  };
  const fail = async (answer: Answer) => {
    const error = await press(answer).then(
      () => 'resolved',
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(CustomerSignOutError);
    return error as CustomerSignOutError;
  };
  return { page, store, fetcher, reload, logouts, press, fail };
}

/** The cart token and the note, as local storage holds them. */
function stored() {
  return { cart: localStorage.getItem(CART), note: localStorage.getItem(NOTE) };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(CART, 'cart-a');
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation(
    (type: string, listener: EventListenerOrEventListenerObject | null) => {
      if (!listener) return;
      added.push([type, listener]);
      add(type, listener);
    },
  );
});

afterEach(() => {
  for (const [type, listener] of added.splice(0)) window.removeEventListener(type, listener);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('signOut: the cart token goes with the request', () => {
  it('sends the token of this site’s cart in the body, noted before the request', async () => {
    const { logouts, press } = await openPage();
    let during: ReturnType<typeof stored> | undefined;

    await press(() => {
      during = stored();
      return cartIs('moved')();
    });

    expect(logouts).toHaveLength(1);
    expect(logouts[0].body).toBe('{"cartToken":"cart-a"}');
    expect(new Headers(logouts[0].headers).get('Content-Type')).toBe('application/json');
    expect(during).toEqual({ cart: 'cart-a', note: 'cart-a' });
  });

  it('takes it from the site’s own tokenStorageKey, and leaves other keys alone', async () => {
    localStorage.setItem('example_cart', 'cart-own');
    const { logouts, press } = await openPage({ tokenStorageKey: 'example_cart' });

    await press(cartIs('moved'));

    expect(logouts[0].body).toBe('{"cartToken":"cart-own"}');
    expect(localStorage.getItem('example_cart')).toBeNull();
    expect(stored().cart).toBe('cart-a');
  });

  /** A cart adapter as `CartRuntime` makes one, under `key`, in use on the page. */
  const useCart = (key: string, token: string) => {
    localStorage.setItem(key, token);
    cartStore.configure({
      adapter: createStorefrontApiCartAdapter({ ...STORE, tokenStorageKey: key }),
    });
  };

  it('sends the cart the page uses, not an old one under the key the session was given', async () => {
    // The header configured the session without the site's new key; the default
    // key still holds a token from before.
    const { logouts, press } = await openPage();
    useCart('example_cart', 'cart-own');

    await press(cartIs('moved'));

    expect(logouts[0].body).toBe('{"cartToken":"cart-own"}');
    expect(localStorage.getItem('example_cart')).toBeNull();
    expect(stored().cart).toBe('cart-a');
  });

  it('sends the cart of the adapter in use now, not of one used before', async () => {
    const { logouts, press } = await openPage();
    useCart('first_cart', 'cart-first');
    useCart('second_cart', 'cart-second');

    await press(cartIs('moved'));

    expect(logouts[0].body).toBe('{"cartToken":"cart-second"}');
    expect(localStorage.getItem('second_cart')).toBeNull();
    expect(localStorage.getItem('first_cart')).toBe('cart-first');
  });

  it('sends no token when the cart the page uses has none', async () => {
    const { logouts, press } = await openPage();
    useCart('example_cart', '');

    await press(said(200, { status: 'anonymous' }));

    expect(logouts[0].body).toBe('{}');
    expect(stored()).toEqual({ cart: 'cart-a', note: null });
  });

  it('signs out without a cart: no token, no note', async () => {
    localStorage.clear();
    const { logouts, reload, press } = await openPage();

    await press(said(200, { status: 'anonymous' }));

    expect(logouts[0].body).toBe('{}');
    expect(stored()).toEqual({ cart: null, note: null });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('signs out when local storage cannot be used', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { reload, press } = await openPage();
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('denied');
    });

    await press(said(200, { status: 'anonymous' }));

    expect(reload).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalled();
  });
});

describe('signOut: what the answer does to the token and the note', () => {
  it.each([
    'moved',
    'nothing_to_move',
    'kept_for_checkout',
    'token_not_valid',
    'a_later_answer',
  ])('a first try answered %s removes both', async (cart) => {
    const { reload, press } = await openPage();

    await press(cartIs(cart));

    expect(stored()).toEqual({ cart: null, note: null });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('a first try answered not_signed_in keeps the token: the cart is the visitor’s', async () => {
    const { store, reload, press } = await openPage();

    await press(cartIs('not_signed_in'));

    expect(stored()).toEqual({ cart: 'cart-a', note: null });
    expect(store.getSnapshot().status).toBe('anonymous');
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each<[string, Answer]>([
    ['a 200 that names no cart', said(200, { status: 'anonymous' })],
    ['a 200 with no body', () => new Response(null, { status: 200 })],
    ['a 204', () => new Response(null, { status: 204 })],
  ])('an older store, %s: signed out, and the token is removed', async (_case, answer) => {
    const { reload, press } = await openPage();

    await press(answer);

    expect(stored()).toEqual({ cart: null, note: null });
    expect(reload).toHaveBeenCalledOnce();
  });

  const brokenBody = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"status":'));
          controller.error(new TypeError('connection lost'));
        },
      }),
    );
  it.each<[string, Answer, object]>([
    ['a 503', unavailable, { status: 503, code: 'sign_out_unavailable' }],
    ['no answer', () => Promise.reject(new TypeError('network')), { status: undefined }],
    ['a connection lost inside the answer', brokenBody, { status: undefined }],
    [
      'half an answer',
      () => new Response('{"status":'),
      { status: undefined, code: 'incomplete_answer' },
    ],
  ])('%s leaves customer, cart and page, and not_signed_in on the retry then removes the token', async (_case, first, error) => {
    const { store, reload, press, fail } = await openPage();
    const before = store.getSnapshot();

    expect(await fail(first)).toMatchObject(error);
    expect(stored()).toEqual({ cart: 'cart-a', note: 'cart-a' });
    expect(store.getSnapshot()).toBe(before);
    expect(hasPageSignedOut()).toBe(false);
    expect(localStorage.getItem(SIGNED_OUT)).toBeNull();
    expect(reload).not.toHaveBeenCalled();

    await press(cartIs('not_signed_in'));
    expect(stored()).toEqual({ cart: null, note: null });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('a body that never ends is unconfirmed at the deadline', async () => {
    const { fail } = await openPage();
    vi.useFakeTimers();

    const failure = fail(() => new Response(new ReadableStream({ start() {} })));
    await vi.advanceTimersByTimeAsync(CUSTOMER_SESSION_DEADLINE_MS);

    expect(await failure).toMatchObject({ code: 'timeout' });
    expect(stored()).toEqual({ cart: 'cart-a', note: 'cart-a' });
  });

  it('the note outlives the page: a retry after a reload is still a retry', async () => {
    await (await openPage()).fail(unavailable);

    const { press } = await openPage();
    await press(cartIs('not_signed_in'));

    expect(stored()).toEqual({ cart: null, note: null });
  });

  it('a note for another cart makes no retry of this one', async () => {
    localStorage.setItem(NOTE, 'cart-before');
    const { press } = await openPage();

    await press(cartIs('not_signed_in'));

    expect(stored()).toEqual({ cart: 'cart-a', note: null });
  });

  it.each([400, 403, 429])('a %i forgets the note and keeps the token', async (status) => {
    const { reload, press, fail } = await openPage();

    expect(await fail(said(status, { error: 'invalid_request' }))).toMatchObject({ status });
    expect(stored()).toEqual({ cart: 'cart-a', note: null });
    expect(reload).not.toHaveBeenCalled();

    // So the next try is a first try.
    await press(cartIs('not_signed_in'));
    expect(stored().cart).toBe('cart-a');
  });

  it('keeps a cart and a note that another tab wrote while the try ran', async () => {
    const { press } = await openPage();

    await press(() => {
      localStorage.setItem(CART, 'cart-b');
      localStorage.setItem(NOTE, 'cart-b');
      return cartIs('moved')();
    });

    expect(stored()).toEqual({ cart: 'cart-b', note: 'cart-b' });
  });
});

describe('signOut: two presses at once', () => {
  it('send one request and reload once; both resolve', async () => {
    const { store, reload, logouts, press } = await openPage();

    await Promise.all([press(cartIs('moved')), store.signOut()]);

    expect(logouts).toHaveLength(1);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('both reject when it fails, and the next press sends a new request', async () => {
    const { store, logouts, press, fail } = await openPage();

    const second = fail(unavailable);
    await expect(store.signOut()).rejects.toBeInstanceOf(CustomerSignOutError);
    await second;
    expect(logouts).toHaveLength(1);

    await press(cartIs('moved'));
    expect(logouts).toHaveLength(2);
  });
});

describe('a sign-out this page did not make', () => {
  const storageEvent = (key: string, newValue: string | null) => {
    const event = new Event('storage');
    Object.assign(event, { key, newValue });
    window.dispatchEvent(event);
  };
  const restore = async () => {
    const event = new Event('pageshow');
    Object.defineProperty(event, 'persisted', { value: true });
    window.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it('a confirmed sign-out tells the other tabs once the token is gone', async () => {
    const { press } = await openPage();
    const real = window.localStorage;
    let tokenWhenTold: string | null | undefined;
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue({
      getItem: (key: string) => real.getItem(key),
      removeItem: (key: string) => real.removeItem(key),
      setItem: (key: string, value: string) => {
        if (key === SIGNED_OUT) tokenWhenTold = real.getItem(CART);
        real.setItem(key, value);
      },
    } as Storage);

    await press(cartIs('moved'));

    expect(tokenWhenTold).toBeNull();
  });

  it('a tab that is told forgets the customer and reloads, sending no sign-out', async () => {
    const { store, reload, logouts } = await openPage();

    storageEvent(SIGNED_OUT, '1');

    expect(hasPageSignedOut()).toBe(true);
    expect(store.getSnapshot()).toEqual({ status: 'anonymous', customer: null });
    expect(reload).toHaveBeenCalledOnce();
    expect(logouts).toHaveLength(0);
    // What the browser holds is the other tab's to change.
    expect(stored().cart).toBe('cart-a');
  });

  it('two session stores on the page: one reload', async () => {
    const { fetcher, reload } = await openPage();
    const own = createCustomerSessionStore({
      location: () => ({ href: 'https://www.example.com/wines', assign: vi.fn(), reload }),
    });
    own.configure({ storefrontApi: STORE, fetcher });
    await vi.waitFor(() => expect(own.getSnapshot().status).toBe('authenticated'));

    storageEvent(SIGNED_OUT, '1');

    expect(reload).toHaveBeenCalledOnce();
    expect(own.getSnapshot().status).toBe('anonymous');
  });

  it('a tab still waiting for its session asks again, and does not reload', async () => {
    resetCartTokenSignOutForTests();
    resetOtherTabSignOutForTests();
    const answers: ((response: Response) => void)[] = [];
    const reload = vi.fn();
    const store = createCustomerSessionStore({
      location: () => ({ href: 'https://www.example.com/wines', assign: vi.fn(), reload }),
    });
    store.configure({
      storefrontApi: STORE,
      fetcher: () => new Promise<Response>((resolve) => answers.push(resolve)),
    });

    storageEvent(SIGNED_OUT, '1');
    answers[1](new Response('{"status":"anonymous"}'));
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe('anonymous'));
    // Answered before the sign-out: too late to count.
    answers[0](new Response(JSON.stringify(ADA)));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(store.getSnapshot().status).toBe('anonymous');
    expect(reload).not.toHaveBeenCalled();
  });

  describe('in a tab that shows a visitor', () => {
    const line = (id: string, quantity: number): CartLine => ({
      id,
      productId: id,
      title: id,
      quantity,
      unitPrice: 4800,
    });
    const cartOf = (...lines: CartLine[]): CartSnapshot => ({
      id: 'cart',
      currency: 'USD',
      itemCount: lines.reduce((sum, { quantity }) => sum + quantity, 0),
      subtotal: 0,
      checkoutUrl: '',
      lines,
      updatedAt: '',
    });
    /** The store's side of the visitor's cart, and the page showing it. */
    async function visitorPage(...lines: CartLine[]) {
      const opened = await openPage({ session: { status: 'anonymous' } });
      const remote = { cart: cartOf(...lines) };
      const adapter = {
        getCart: vi.fn(async () => remote.cart),
        addItem: vi.fn(async () => remote.cart),
        updateItem: vi.fn(async (id: string, quantity: number) => {
          remote.cart = cartOf(
            ...remote.cart.lines.map((each) => (each.id === id ? { ...each, quantity } : each)),
          );
          return remote.cart;
        }),
        removeItem: vi.fn(async () => remote.cart),
        createCheckout: vi.fn(async () => ({ url: '' })),
      } satisfies CartAdapter;
      cartStore.configure({ adapter, initialCart: null });
      // `initialCart: null` does not count as a cart already read.
      await cartStore.refresh();
      return { ...opened, remote, adapter };
    }
    const shown = () =>
      cartStore.getSnapshot().cart?.lines.map(({ id, quantity }) => [id, quantity]);

    it('a change made just before the signal is saved and stays; nothing reloads', async () => {
      const { adapter, reload } = await visitorPage(line('L1', 1));

      void cartStore.updateItem('L1', 2);
      storageEvent(SIGNED_OUT, '1');
      await vi.waitFor(() => expect(adapter.getCart).toHaveBeenCalledTimes(2));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(adapter.updateItem).toHaveBeenCalledWith('L1', 2);
      expect(shown()).toEqual([['L1', 2]]);
      expect(hasPageSignedOut()).toBe(false);
      expect(reload).not.toHaveBeenCalled();
      expect(stored().cart).toBe('cart-a');
    });

    it('a change made while the cart is read stays too', async () => {
      const { adapter, remote } = await visitorPage(line('L1', 1));
      const old = remote.cart;
      adapter.getCart.mockImplementationOnce(async () => {
        void cartStore.updateItem('L1', 3);
        return old;
      });

      storageEvent(SIGNED_OUT, '1');
      await vi.waitFor(() => expect(adapter.getCart).toHaveBeenCalledTimes(3));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(adapter.updateItem).toHaveBeenCalledWith('L1', 3);
      expect(shown()).toEqual([['L1', 3]]);
    });

    it('a cart that is gone disappears, with a failed change to it', async () => {
      const { adapter, remote, reload } = await visitorPage(line('L1', 1));
      adapter.updateItem.mockRejectedValueOnce(new Error('no cart'));
      remote.cart = cartOf();

      void cartStore.updateItem('L1', 2);
      storageEvent(SIGNED_OUT, '1');
      await vi.waitFor(() => expect(shown()).toEqual([]));

      expect(cartStore.getSnapshot()).toMatchObject({ error: null, lineSync: {} });
      expect(reload).not.toHaveBeenCalled();
    });

    it('a newer cart shows, and a line that could not be saved stays with it', async () => {
      const { adapter, remote } = await visitorPage(line('L1', 1));
      adapter.addItem.mockRejectedValueOnce(new Error('offline'));
      remote.cart = cartOf(line('L2', 1));

      void cartStore.addItem({
        productId: 'p3',
        purchaseOptionId: 'v3',
        display: { title: 'Rosé', unitPrice: 2000 },
      });
      storageEvent(SIGNED_OUT, '1');
      await vi.waitFor(() => expect(shown()?.map(([id]) => id)).toContain('L2'));

      expect(cartStore.getSnapshot().cart?.lines.map(({ title }) => title)).toEqual(['Rosé', 'L2']);
      expect(Object.keys(cartStore.getSnapshot().lineSync)).toHaveLength(1);
    });

    it('a failed read leaves the cart as it is', async () => {
      const { adapter } = await visitorPage(line('L1', 1));
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      adapter.getCart.mockRejectedValueOnce(new Error('offline'));

      storageEvent(SIGNED_OUT, '1');
      await vi.waitFor(() => expect(error).toHaveBeenCalled());

      expect(shown()).toEqual([['L1', 1]]);
    });
  });

  it('any other change of storage does nothing', async () => {
    const { store, reload } = await openPage();

    storageEvent(CART, null);
    storageEvent(NOTE, 'cart-a');
    storageEvent(SIGNED_OUT, null);

    expect(store.getSnapshot().status).toBe('authenticated');
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ['nobody is signed in any more', { status: 'anonymous' }],
    ['someone else is signed in', { status: 'authenticated', customer: { id: 'cus_2' } }],
  ])('a restored page reloads when %s; the cart stays', async (_case, session) => {
    const { page, reload } = await openPage();
    page.session = session;

    await restore();

    expect(reload).toHaveBeenCalledOnce();
    expect(stored().cart).toBe('cart-a');
  });

  it('a restored page stays when the same customer is signed in, or the read fails', async () => {
    const { page, reload } = await openPage();

    await restore();
    page.session = { unexpected: true };
    await restore();

    expect(page.sessionReads).toBe(3);
    expect(reload).not.toHaveBeenCalled();
  });
});
