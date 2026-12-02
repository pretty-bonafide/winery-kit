// The store and the live adapter together, against the platform's recorded
// answers (paco, 2026-12-01): what a shopper sees after a configured-bundle add
// settles.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LIVE_CONFIGURED_BUNDLE_CART from './__fixtures__/live-configured-bundle-cart.json';
import { cartStore } from './cart-store';
import type { CartAddInput, CartSnapshot } from './cart-types';
import { createStorefrontApiCartAdapter } from './storefront-api-cart-adapter';

const BASE = 'https://api.example.com/public/v1';

const EMPTY: CartSnapshot = {
  id: 'cart',
  currency: 'USD',
  itemCount: 0,
  subtotal: 0,
  checkoutUrl: '',
  lines: [],
  updatedAt: '2026-12-01T00:00:00.000Z',
};

/** The add paco's Pick a Pair sends, captioned from the product read. */
const PAIR: CartAddInput = {
  kind: 'configured-bundle',
  productVariationId: 'VOWtRULCOoNGBE3s5rEWf',
  productSlug: '2026-holiday-pack',
  choices: [
    { candidateVariationId: 'Hb36agGFmOtTmUIHxvPnE', units: 1 },
    { candidateVariationId: 'NArHapUncDijD8cwk3kiI', units: 1 },
  ],
  expectedUnitPriceCents: 13500,
  quantity: 1,
  display: {
    // A title the platform does not give the line, to show it is replaced.
    title: 'Pick a Pair',
    unitPrice: 13500,
    components: [
      { title: '2022 Among the Ranks', quantity: 1 },
      { title: '2022 Hermosillo', quantity: 1 },
    ],
  },
};

function liveAdapter() {
  let cart: unknown = { id: LIVE_CONFIGURED_BUNDLE_CART.id, items: [] };
  const fetcher = vi.fn(async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${url.slice(BASE.length)}`;
    if (key === 'POST /carts/current/items') {
      cart = LIVE_CONFIGURED_BUNDLE_CART;
      return new Response(
        JSON.stringify({
          draftId: LIVE_CONFIGURED_BUNDLE_CART.id,
          itemId: 'NLYLaW5W-TQvlAqdRLCAv',
          productId: 'q5Ij5wquNLCWPpOka5J42',
          unitPriceCents: 13500,
        }),
      );
    }
    if (key === 'GET /carts/current') return new Response(JSON.stringify(cart));
    throw new Error(`unexpected request ${key}`);
  });
  return createStorefrontApiCartAdapter({
    baseUrl: BASE,
    publishableKey: 'pk_test',
    tokenStorage: {
      getCartToken: () => 'cart-token',
      setCartToken: () => {},
      clearCartToken: () => {},
    },
    fetcher: fetcher as unknown as typeof fetch,
    mintIdempotencyKey: () => 'key-aaaaaaaa',
  });
}

describe('a configured-bundle add against the live answers', () => {
  beforeEach(() => {
    cartStore.configure({ adapter: liveAdapter(), initialCart: EMPTY });
  });

  it("settles on the platform's line: its caption and its title", async () => {
    const added = cartStore.addItem(PAIR);
    expect(cartStore.getSnapshot().cart?.lines[0]).toMatchObject({
      title: 'Pick a Pair',
      components: PAIR.display?.components,
    });

    await added;

    const [line] = cartStore.getSnapshot().cart?.lines ?? [];
    expect(line?.components).toEqual([
      { title: '2022 Among the Ranks — Bottle', quantity: 1 },
      { title: '2022 Hermosillo — Bottle', quantity: 1 },
    ]);
    expect(line?.title).toBe('2026 Holiday Pack');
    expect(line?.quantity).toBe(1);
  });
});
