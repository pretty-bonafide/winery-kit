// One press can add several tickets (or a shopper two wines at once), and each
// new line is written on its own. They must all land in one cart.
import { describe, expect, it, vi } from 'vitest';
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

async function addTwoAtOnce(storedToken: string | null) {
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
  const { carts, fetcher } = fakeStore();
  const adapter = createStorefrontApiCartAdapter({
    baseUrl: BASE,
    publishableKey: 'pk_test',
    tokenStorage,
    fetcher: fetcher as unknown as typeof fetch,
  });
  await Promise.all(
    ['var-general', 'var-table'].map((id) =>
      adapter.addItem({ productId: 'brunch', purchaseOptionId: id }),
    ),
  );
  return { carts, token };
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
