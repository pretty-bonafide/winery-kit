// One press can add several tickets (or a shopper two wines at once), and each
// new line is written on its own. They must all land in one cart.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CartTokenStorage } from './storefront-api-cart-adapter';
import { createStorefrontApiCartAdapter } from './storefront-api-cart-adapter';

const BASE = 'https://api.example.com/public/v1';

/** A store that mints a new cart per `POST /carts` and refuses tokens it did
 * not mint. */
function fakeStore() {
  const carts = new Map<string, string[]>();
  const fetcher = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = `${init.method ?? 'GET'} ${url.slice(BASE.length)}`;
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (path === 'POST /carts') {
      const cartToken = `cart-${carts.size + 1}`;
      carts.set(cartToken, []);
      return Response.json({ cartToken, draftId: cartToken });
    }
    const cart = carts.get(new Headers(init.headers).get('X-Cart-Token') ?? '');
    if (!cart) return Response.json({ error: 'invalid_cart_token' }, { status: 401 });
    if (path === 'POST /carts/current/items') {
      cart.push(JSON.parse(init.body as string).productVariationId);
      return Response.json({ draftId: 'd', itemId: `item-${cart.length}` });
    }
    return Response.json({
      id: 'd',
      items: cart.map((id) => ({ id, productVariationId: id, name: id, quantity: 1, price: 100 })),
    });
  });
  return { carts, fetcher };
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

function adapterFor(fetcher: Fetch, storedToken: string | null = null) {
  let token = storedToken;
  const tokenStorage: CartTokenStorage = {
    getCartToken: () => token,
    setCartToken: (value) => {
      token = value;
    },
    clearCartToken: () => {
      token = null;
    },
  };
  const adapter = createStorefrontApiCartAdapter({
    baseUrl: BASE,
    publishableKey: 'pk_test',
    tokenStorage,
    fetcher: fetcher as unknown as typeof fetch,
  });
  const add = (id: string) => adapter.addItem({ productId: 'brunch', purchaseOptionId: id });
  return { add, token: () => token };
}

async function addTwoAtOnce(storedToken: string | null) {
  const { carts, fetcher } = fakeStore();
  const { add, token } = adapterFor(fetcher, storedToken);
  await Promise.all([add('var-general'), add('var-table')]);
  return { carts, token: token() };
}

describe('two adds at once', () => {
  it('create one cart when the browser has none', async () => {
    const { carts, token } = await addTwoAtOnce(null);
    expect([...carts.keys()]).toEqual(['cart-1']);
    expect(carts.get(token ?? '')?.sort()).toEqual(['var-general', 'var-table']);
  });

  it('create one cart when the stored token is refused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { carts, token } = await addTwoAtOnce('dead-token');
    expect([...carts.keys()]).toEqual(['cart-1']);
    expect(carts.get(token ?? '')?.sort()).toEqual(['var-general', 'var-table']);
  });
});

describe('two adds waiting for a cart that is not made', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fail together when the store refuses it, and the next add makes a cart', async () => {
    const { carts, fetcher } = fakeStore();
    let creations = 0;
    const { add, token } = adapterFor(async (url, init) => {
      if (url.endsWith('/carts')) {
        creations += 1;
        if (creations === 1) return new Response(null, { status: 500 });
      }
      return fetcher(url, init);
    });
    const waiting = await Promise.allSettled([add('var-a'), add('var-b')]);
    expect(waiting.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    expect(creations).toBe(1);

    await add('var-c');
    expect(carts.get(token() ?? '')).toEqual(['var-c']);
  });

  it('fail together when it never comes, and a late answer replaces nothing', async () => {
    vi.useFakeTimers();
    const { carts, fetcher } = fakeStore();
    let answerLate: (response: Response) => void = () => {};
    let signal: AbortSignal | null | undefined;
    const { add, token } = adapterFor((url, init) => {
      if (!url.endsWith('/carts') || signal) return fetcher(url, init);
      signal = init?.signal;
      return new Promise((resolve) => {
        answerLate = resolve;
      });
    });
    const waiting = Promise.allSettled([add('var-a'), add('var-b')]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await waiting).toMatchObject([
      { status: 'rejected', reason: { code: 'cart_unavailable' } },
      { status: 'rejected', reason: { code: 'cart_unavailable' } },
    ]);
    expect(signal?.aborted).toBe(true);

    const next = add('var-c');
    await vi.advanceTimersByTimeAsync(10);
    await next;
    answerLate(Response.json({ cartToken: 'late', draftId: 'late' }));
    await vi.advanceTimersByTimeAsync(10);
    expect(token()).toBe('cart-1');
    expect(carts.get('cart-1')).toEqual(['var-c']);
    expect(vi.getTimerCount()).toBe(0);
  });
});
