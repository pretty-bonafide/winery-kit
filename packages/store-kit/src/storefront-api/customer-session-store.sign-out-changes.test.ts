// A sign-out while the cart is being changed: the cart store, the Storefront API
// adapter and the session store together, against a pretend store that moves the
// cart it is told of into the customer's account. Two windows are two copies of
// the modules on the browser's one local storage.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const STORE = { baseUrl: 'https://store.example.com/api', publishableKey: 'pk_test' };
const CART = 'wine_turbo_public_cart_token';
const CREATE = 'POST /carts';
const ADD = 'POST /carts/current/items';
const LOGOUT = 'POST /auth/logout';

class Store {
  isSignedIn = true;
  carts = new Map<string, Map<string, number>>();
  account = new Map<string, number>();
  calls: string[] = [];
  /** Answers held back, by request: a time, or for ever. */
  slow: Record<string, number> = {};
  logoutFails = false;

  /** Every request but the reads. */
  changes = () => this.calls.filter((call) => !/^GET|quote$/.test(call));

  bottles = (token: string | null) => Object.fromEntries(this.carts.get(token ?? '') ?? []);

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input).replace(STORE.baseUrl, '');
    const key = `${init.method ?? 'GET'} ${path}`;
    this.calls.push(key);
    const token = new Headers(init.headers).get('X-Cart-Token') ?? '';
    const body = init.body ? JSON.parse(init.body as string) : {};
    const response = this.answer(key, token, body);
    const wait = this.slow[key];
    if (wait === Number.POSITIVE_INFINITY) return new Promise<Response>(() => {});
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    return response;
  };

  private answer(key: string, token: string, body: Record<string, string & number>) {
    const cart = this.carts.get(token);
    if (key === 'GET /auth/session')
      return Response.json(
        this.isSignedIn
          ? { status: 'authenticated', customer: { id: 'ada' } }
          : { status: 'anonymous' },
      );
    if (key === CREATE) {
      const cartToken = `cart-${this.carts.size + 1}`;
      this.carts.set(cartToken, new Map());
      return Response.json({ cartToken, draftId: cartToken });
    }
    if (key === LOGOUT) {
      if (this.logoutFails) return Response.json({}, { status: 503 });
      this.isSignedIn = false;
      const moved = this.carts.get(body.cartToken);
      if (!moved) return Response.json({ status: 'anonymous' });
      this.carts.delete(body.cartToken);
      for (const [id, count] of moved) this.account.set(id, (this.account.get(id) ?? 0) + count);
      return Response.json({ status: 'anonymous', cart: 'moved' });
    }
    if (!cart) return Response.json({ error: 'not_found' }, { status: 404 });
    if (key === ADD) {
      const id = body.productVariationId;
      cart.set(id, (cart.get(id) ?? 0) + body.quantity);
      return Response.json({ itemId: id });
    }
    if (key.startsWith('PATCH ')) {
      cart.set(key.split('/').pop() ?? '', body.quantity);
      return Response.json({});
    }
    return Response.json({
      id: token,
      items: [...cart].map(([id, quantity]) => ({
        id,
        quantity,
        productVariationId: id,
        productSlug: id,
        name: id,
        listPrice: 4200,
        price: 4200,
      })),
    });
  }
}

let store: Store;
const added: [string, EventListenerOrEventListenerObject][] = [];
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const token = () => localStorage.getItem(CART);

/** One window of the site. */
async function openWindow() {
  vi.resetModules();
  const { cartStore } = await import('../cart/cart-store.js');
  const { createStorefrontApiCartAdapter } = await import('../cart/storefront-api-cart-adapter.js');
  const { createCustomerSessionStore } = await import('./customer-session-store.js');
  const reload = vi.fn();
  const session = createCustomerSessionStore({
    location: () => ({ href: 'https://www.example.com/wines', assign: vi.fn(), reload }),
  });
  cartStore.configure({ adapter: createStorefrontApiCartAdapter(STORE), initialCart: null });
  session.configure({ storefrontApi: STORE });
  await cartStore.refresh();
  await pass(10);
  store.calls = [];
  const add = (id: string) =>
    cartStore.addItem({ productId: id, purchaseOptionId: id, variantId: id, quantity: 1 });
  /** Sign out, and how it ended. */
  const press = () => {
    const sign = { end: 'waiting' };
    session.signOut().then(
      () => (sign.end = 'signed out'),
      () => (sign.end = 'failed'),
    );
    return sign;
  };
  const shown = () =>
    Object.fromEntries(
      (cartStore.getSnapshot().cart?.lines ?? []).map((line) => [
        line.purchaseOptionId,
        line.quantity,
      ]),
    );
  return { cartStore, add, press, shown, reload };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  store = new Store();
  vi.stubGlobal('fetch', store.fetch);
  localStorage.clear();
  const listen = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation(
    (type: string, listener: EventListenerOrEventListenerObject | null) => {
      if (!listener) return;
      added.push([type, listener]);
      listen(type, listener);
    },
  );
});

afterEach(() => {
  for (const [type, listener] of added.splice(0)) window.removeEventListener(type, listener);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Sign out while the cart is changed', () => {
  it.each([
    ['just pressed', 0],
    ['on its way', 600],
  ])('the first bottle of all, %s: it goes into the account, and no cart is left', async (_when, ms) => {
    store.slow = { [CREATE]: 1000, [ADD]: 500, [LOGOUT]: 2000 };
    const page = await openWindow();
    void page.add('syrah');
    await pass(ms);
    const sign = page.press();
    await pass(5000);

    expect(sign.end).toBe('signed out');
    expect(Object.fromEntries(store.account)).toEqual({ syrah: 1 });
    expect([token(), page.shown()]).toEqual([null, {}]);
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('a bottle beside others: all of them go into the account', async () => {
    const page = await openWindow();
    void page.add('syrah');
    await pass(1000);
    store.slow = { [ADD]: 1500 };
    void page.add('merlot');
    void page.cartStore.updateItem(page.cartStore.getSnapshot().cart?.lines[0]?.id ?? '', 3);
    const sign = page.press();
    await pass(3000);

    expect(sign.end).toBe('signed out');
    expect(Object.fromEntries(store.account)).toEqual({ syrah: 3, merlot: 1 });
    expect(token()).toBeNull();
  });

  it('nothing under way: it is sent at once', async () => {
    const page = await openWindow();
    page.press();
    expect(store.calls).toEqual([LOGOUT]);
  });

  it('an add that never answers: signed out after three seconds', async () => {
    store.slow = { [CREATE]: Number.POSITIVE_INFINITY };
    const page = await openWindow();
    void page.add('syrah');
    const sign = page.press();
    await pass(2900);
    expect([sign.end, store.calls]).toEqual(['waiting', [CREATE]]);
    await pass(200);
    expect([sign.end, token()]).toEqual(['signed out', null]);
  });

  it.each([
    ['before', 4000],
    ['after', 7000],
  ])('a cart made too late, %s the answer to the sign-out, is thrown away', async (_when, ms) => {
    store.slow = { [CREATE]: ms, [LOGOUT]: 2000 };
    const page = await openWindow();
    void page.add('syrah');
    const sign = page.press();
    await pass(12_000);

    expect(sign.end).toBe('signed out');
    expect([token(), page.shown()]).toEqual([null, {}]);
    expect(store.calls).toEqual([CREATE, LOGOUT]);
  });

  it('a change made after the press is not sent, and goes with the sign-out', async () => {
    const page = await openWindow();
    void page.add('syrah');
    await pass(1000);
    store.slow = { [ADD]: 1000, [LOGOUT]: 1000 };
    void page.add('merlot');
    page.press();
    const line = page.cartStore.getSnapshot().cart?.lines[0]?.id ?? '';
    const late = [
      page.add('zinfandel'),
      page.cartStore.updateItem(line, 5),
      page.cartStore.removeItem(line),
      page.cartStore.checkout(),
    ].map((change) => change.catch((error) => error.code));
    await pass(4000);

    expect(await Promise.all(late)).toEqual(Array(4).fill('signed_out'));
    expect(Object.fromEntries(store.account)).toEqual({ syrah: 1, merlot: 1 });
    expect(page.reload).toHaveBeenCalledOnce();
  });
});

describe('a Sign out that fails', () => {
  it('leaves the cart as it was, and changes made meanwhile are then written', async () => {
    store.logoutFails = true;
    store.slow = { [CREATE]: 1000, [LOGOUT]: 1000 };
    const page = await openWindow();
    void page.add('syrah');
    const sign = page.press();
    await pass(1500);
    void page.add('merlot');
    await pass(100);
    expect(store.changes().at(-1)).toBe(LOGOUT);
    await pass(3000);

    expect([sign.end, token()]).toEqual(['failed', 'cart-1']);
    expect(page.shown()).toEqual({ syrah: 1, merlot: 1 });
    expect(store.bottles('cart-1')).toEqual({ syrah: 1, merlot: 1 });
    expect(page.reload).not.toHaveBeenCalled();

    store.logoutFails = false;
    page.press();
    await pass(2000);
    expect(Object.fromEntries(store.account)).toEqual({ syrah: 1, merlot: 1 });
    expect(token()).toBeNull();
  });

  it('a cart made too late for it is kept, and its bottle added', async () => {
    store.logoutFails = true;
    store.slow = { [CREATE]: 4000, [LOGOUT]: 2000 };
    const page = await openWindow();
    void page.add('syrah');
    const sign = page.press();
    await pass(4800);
    expect([sign.end, token()]).toEqual(['waiting', null]);
    await pass(1000);

    expect([sign.end, token()]).toEqual(['failed', 'cart-1']);
    expect(store.bottles('cart-1')).toEqual({ syrah: 1 });
    expect(page.cartStore.getSnapshot().lineSync).toEqual({});
  });
});

describe('two windows of the site', () => {
  it.each([
    ['before', 1500],
    ['after', 3000],
  ])('the other makes its first cart, answered %s this one is signed out: no cart is left', async (_when, ms) => {
    store.slow = { [CREATE]: ms, [LOGOUT]: 2000 };
    const other = await openWindow();
    const page = await openWindow();
    void other.add('syrah');
    await pass(500);
    const sign = page.press();
    await pass(6000);

    expect([sign.end, token()]).toEqual(['signed out', null]);
    // The next visitor's cart works there.
    store.slow = {};
    void other.add('merlot');
    await pass(1000);
    expect(store.bottles(token())).toMatchObject({ merlot: 1 });
  });

  it('a cart both use: what the other added is in the account', async () => {
    const other = await openWindow();
    void other.add('syrah');
    await pass(1000);
    const page = await openWindow();
    page.press();
    await pass(100);
    expect(Object.fromEntries(store.account)).toEqual({ syrah: 1 });
    expect(token()).toBeNull();
  });
});
