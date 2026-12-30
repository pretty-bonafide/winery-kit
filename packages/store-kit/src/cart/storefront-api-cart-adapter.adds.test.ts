import { describe, expect, it, vi } from 'vitest';
import type { CartAdapter, CartAddInput } from './cart-types';
import { CartRequestError, CartUnreadError } from './cart-types';
import type { CartTokenStorage } from './storefront-api-cart-adapter';
import { cartAddRequestBody, createStorefrontApiCartAdapter } from './storefront-api-cart-adapter';

const BASE = 'https://api.example.com/public/v1';

const GIFT: CartAddInput = {
  kind: 'gift-card',
  productId: 'gift-product',
  amountCents: 5000,
  recipientEmail: 'jo@example.com',
  message: 'Happy holidays',
};

const PACK: CartAddInput = {
  kind: 'configured-bundle',
  productVariationId: 'pack-variation',
  choices: [
    { candidateVariationId: 'cand-a', units: 1 },
    { candidateVariationId: 'cand-b', units: 1 },
  ],
  expectedUnitPriceCents: 13500,
};

function memoryTokenStorage(token: string | null = 'cart-token-1'): CartTokenStorage {
  let current = token;
  return {
    getCartToken: () => current,
    setCartToken: (value) => {
      current = value;
    },
    clearCartToken: () => {
      current = null;
    },
  };
}

const EMPTY_CART = JSON.stringify({ id: 'draft-1', items: [] });

type Route = (init: RequestInit, call: number) => Response;

/** A fetcher answering by `METHOD path`; each route sees how often it was hit. */
function routedFetcher(routes: Record<string, Route>) {
  const hits = new Map<string, number>();
  const fetcher = vi.fn(async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${url.slice(BASE.length)}`;
    const route = routes[key];
    if (!route) throw new Error(`unexpected request ${key}`);
    const call = (hits.get(key) ?? 0) + 1;
    hits.set(key, call);
    return route(init, call);
  });
  return fetcher;
}

function adapterWith(fetcher: ReturnType<typeof routedFetcher>, keys = ['key-aaaaaaaa']) {
  const mint = vi.fn(() => keys.shift() ?? 'key-exhausted');
  const adapter = createStorefrontApiCartAdapter({
    baseUrl: BASE,
    publishableKey: 'pk_test',
    tokenStorage: memoryTokenStorage(),
    fetcher: fetcher as unknown as typeof fetch,
    mintIdempotencyKey: mint,
  });
  return { adapter, mint };
}

function postBodies(fetcher: ReturnType<typeof routedFetcher>) {
  return fetcher.mock.calls
    .filter(([url, init]) => url.endsWith('/carts/current/items') && init?.method === 'POST')
    .map(([, init]) => JSON.parse(init?.body as string) as Record<string, unknown>);
}

const added = (itemId = 'item-1') =>
  new Response(
    JSON.stringify({ draftId: 'draft-1', itemId, productId: 'p', unitPriceCents: 5000 }),
  );

describe('cartAddRequestBody', () => {
  it('keeps a product add exactly as before: no kind, variation and quantity', () => {
    expect(
      cartAddRequestBody({ productId: 'cab', purchaseOptionId: 'v-cab', quantity: 2 }),
    ).toEqual({ productVariationId: 'v-cab', quantity: 2 });
  });

  it("sends a gift card as the platform's gift_card arm with the key", () => {
    expect(cartAddRequestBody(GIFT, 'key-aaaaaaaa')).toEqual({
      kind: 'gift_card',
      productId: 'gift-product',
      amountCents: 5000,
      recipientEmail: 'jo@example.com',
      message: 'Happy holidays',
      idempotencyKey: 'key-aaaaaaaa',
    });
  });

  it('leaves a gift card message out when there is none', () => {
    const { message: _message, ...noMessage } = GIFT as Extract<
      CartAddInput,
      { kind: 'gift-card' }
    >;
    expect(cartAddRequestBody(noMessage, 'key-aaaaaaaa')).not.toHaveProperty('message');
  });

  it('refuses a gift card without a key or with a fractional amount', () => {
    expect(() => cartAddRequestBody(GIFT)).toThrow(CartRequestError);
    expect(() =>
      cartAddRequestBody({ ...GIFT, amountCents: 10.5 } as CartAddInput, 'key-aaaaaaaa'),
    ).toThrow(CartRequestError);
  });

  it('sends a configured bundle as a product add with its configuration and price', () => {
    expect(cartAddRequestBody(PACK)).toEqual({
      productVariationId: 'pack-variation',
      quantity: 1,
      configuration: {
        choices: [
          { candidateVariationId: 'cand-a', units: 1 },
          { candidateVariationId: 'cand-b', units: 1 },
        ],
        modifierIds: [],
      },
      expectedUnitPriceCents: 13500,
    });
  });

  it('refuses a configured bundle with no choice or a bad quantity', () => {
    expect(() => cartAddRequestBody({ ...PACK, choices: [] } as CartAddInput)).toThrow(
      CartRequestError,
    );
    expect(() => cartAddRequestBody({ ...PACK, quantity: 0 } as CartAddInput)).toThrow(
      'Quantity must be at least 1.',
    );
  });
});

describe('addItem: gift cards and configured bundles', () => {
  it('returns the cart with the id of the line the add wrote', async () => {
    const fetcher = routedFetcher({
      'POST /carts/current/items': () => added('gift-line-1'),
      'GET /carts/current': () => new Response(EMPTY_CART),
    });
    const { adapter } = adapterWith(fetcher);

    const result = await adapter.addItem(GIFT);

    expect(result.addedLineId).toBe('gift-line-1');
    expect(postBodies(fetcher)[0]).toMatchObject({
      kind: 'gift_card',
      idempotencyKey: 'key-aaaaaaaa',
    });
  });

  it('answers the line a product add wrote', async () => {
    const fetcher = routedFetcher({
      'POST /carts/current/items': () => added(),
      'GET /carts/current': () => new Response(EMPTY_CART),
    });
    const { adapter } = adapterWith(fetcher);

    const result = await adapter.addItem({ productId: 'cab', purchaseOptionId: 'v-cab' });

    expect(result.addedLineId).toBe('item-1');
  });

  it.each([
    ['an add', (cart: CartAdapter) => cart.addItem({ productId: 'cab', variantId: 'v' }), 'item-1'],
    ['a change', (cart: CartAdapter) => cart.updateItem('item-1', 2), undefined],
    ['a removal', (cart: CartAdapter) => cart.removeItem('item-1'), undefined],
  ])('%s that is stored while the cart can’t be read is not a failed write', async (_name, write, lineId) => {
    const fetcher = routedFetcher({
      'POST /carts/current/items': () => added(),
      'PATCH /carts/current/items/item-1': () => new Response('{}'),
      'DELETE /carts/current/items/item-1': () => new Response('{}'),
      'GET /carts/current': () => new Response('{}', { status: 500 }),
    });
    const { adapter } = adapterWith(fetcher);
    const failure = await write(adapter).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CartUnreadError);
    expect((failure as CartUnreadError).lineId).toBe(lineId);
  });

  it('reuses the gift card key when the add is retried on a fresh cart', async () => {
    const fetcher = routedFetcher({
      'POST /carts/current/items': (_init, call) =>
        call === 1
          ? new Response(JSON.stringify({ message: 'Invalid cart token' }), { status: 401 })
          : added('gift-line-2'),
      'POST /carts': () => new Response(JSON.stringify({ cartToken: 'fresh', draftId: 'd2' })),
      'GET /carts/current': () => new Response(EMPTY_CART),
    });
    const { adapter, mint } = adapterWith(fetcher, ['key-first-1', 'key-second-2']);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await adapter.addItem(GIFT);

    expect(mint).toHaveBeenCalledTimes(1);
    expect(postBodies(fetcher).map((body) => body.idempotencyKey)).toEqual([
      'key-first-1',
      'key-first-1',
    ]);
    expect(result.addedLineId).toBe('gift-line-2');
    error.mockRestore();
  });

  it('reuses the gift card key on the sign-in renewal retry', async () => {
    const fetcher = routedFetcher({
      'POST /carts/current/items': (_init, call) =>
        call === 1
          ? new Response(JSON.stringify({ error: 'token_expired' }), { status: 401 })
          : added('gift-line-3'),
      'POST /auth/refresh': () => new Response('{}'),
      'GET /carts/current': () => new Response(EMPTY_CART),
    });
    const { adapter, mint } = adapterWith(fetcher, ['key-renewal-1', 'key-other-2']);

    await adapter.addItem(GIFT);

    expect(mint).toHaveBeenCalledTimes(1);
    expect(postBodies(fetcher).map((body) => body.idempotencyKey)).toEqual([
      'key-renewal-1',
      'key-renewal-1',
    ]);
  });

  it('mints a new key for each gift card add', async () => {
    const fetcher = routedFetcher({
      'POST /carts/current/items': () => added(),
      'GET /carts/current': () => new Response(EMPTY_CART),
    });
    const { adapter } = adapterWith(fetcher, ['key-one-11', 'key-two-22']);

    await adapter.addItem(GIFT);
    await adapter.addItem(GIFT);

    expect(postBodies(fetcher).map((body) => body.idempotencyKey)).toEqual([
      'key-one-11',
      'key-two-22',
    ]);
  });

  it('mints a key the platform accepts by default', async () => {
    const fetcher = routedFetcher({
      'POST /carts/current/items': () => added(),
      'GET /carts/current': () => new Response(EMPTY_CART),
    });
    const adapter = createStorefrontApiCartAdapter({
      baseUrl: BASE,
      publishableKey: 'pk_test',
      tokenStorage: memoryTokenStorage(),
      fetcher: fetcher as unknown as typeof fetch,
    });

    await adapter.addItem(GIFT);

    expect(postBodies(fetcher)[0]?.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
  });
});

describe('addItem refusals', () => {
  async function refusalOf(status: number, body: unknown, input: CartAddInput = PACK) {
    const fetcher = routedFetcher({
      'POST /carts/current/items': () => new Response(JSON.stringify(body), { status }),
    });
    const { adapter } = adapterWith(fetcher);
    try {
      await adapter.addItem(input);
    } catch (error) {
      expect(error).toBeInstanceOf(CartRequestError);
      return error as CartRequestError;
    }
    throw new Error('expected the add to be refused');
  }

  const body = (message: string, data: unknown) => ({
    defined: true,
    code: 'BAD_REQUEST',
    status: 400,
    message,
    data,
  });

  it.each([
    ['configuration_required', {}, 'configuration_refused'],
    [
      'configuration_refused',
      { refusal: { reason: 'group_unsatisfied', groupId: 'g', groupName: 'G' } },
      'configuration_refused',
    ],
    ['price_changed', { unitPriceCents: 14000 }, 'price_changed'],
    ['gift_card_not_found', {}, 'gift_card_refused'],
    ['gift_card_amount_not_offered', {}, 'gift_card_refused'],
    ['gift_card_requires_gift_line', {}, 'gift_card_refused'],
    ['idempotency_key_reused', {}, 'gift_card_refused'],
    ['quantity_fixed', { lineKind: 'gift_card' }, 'quantity_fixed'],
    ['component_line_fixed', {}, 'quantity_fixed'],
    ['not_offered', { cause: 'on_premise_only' }, 'item_unavailable'],
    ['out_of_stock', { stock: { available: 0 } }, 'item_unavailable'],
    ['insufficient_stock', { stock: { available: 1 } }, 'item_unavailable'],
    [
      'exceeds_limit',
      { quantityLimit: { limit: 2, redeemed: 2, available: 0, basis: 'stock' } },
      'allocation_exceeded',
    ],
    ['invalid_input', { issues: [{ message: 'Bad', path: ['x'] }] }, 'invalid_input'],
    ['invalid_request', {}, 'invalid_quantity'],
  ])('maps %s to %s with its typed refusal and the platform message', async (reason, data, _label) => {
    const error = await refusalOf(400, body(`Platform says ${reason}`, { reason, ...data }));
    expect(error.message).toBe(`Platform says ${reason}`);
    expect(error.refusal?.reason).toBe(reason);
    expect(error.status).toBe(400);
  });

  it.each([
    ['configuration_required', 'configuration_refused'],
    ['price_changed', 'price_changed'],
    ['gift_card_not_found', 'gift_card_refused'],
    ['quantity_fixed', 'quantity_fixed'],
    ['not_offered', 'item_unavailable'],
    ['invalid_input', 'invalid_input'],
  ])('gives %s the cart error code %s', async (reason, code) => {
    const error = await refusalOf(400, body('No', { reason }));
    expect(error.code).toBe(code);
  });

  it('shows an unknown reason as an unrecognized refusal with its message', async () => {
    const error = await refusalOf(400, body('A brand new refusal.', { reason: 'brand_new' }));
    expect(error.message).toBe('A brand new refusal.');
    expect(error.refusal).toEqual({ reason: 'unrecognized', platformReason: 'brand_new' });
  });

  it('reads a 403 as restricted and a 409 as a locked cart', async () => {
    const forbidden = await refusalOf(403, {
      defined: true,
      code: 'FORBIDDEN',
      status: 403,
      message: 'Members only.',
      data: { reason: 'restricted' },
    });
    expect(forbidden.code).toBe('item_unavailable');
    expect(forbidden.refusal).toEqual({ reason: 'restricted' });
    expect(forbidden.message).toBe('Members only.');

    const locked = await refusalOf(409, {
      defined: true,
      code: 'CONFLICT',
      status: 409,
      message: 'Cart is locked by an in-progress checkout',
    });
    expect(locked.refusal).toEqual({ reason: 'cart_locked' });
    expect(locked.message).toBe('Cart is locked by an in-progress checkout');
  });

  it('refuses a PATCH on a gift card with quantity_fixed', async () => {
    const fetcher = routedFetcher({
      'PATCH /carts/current/items/gift-line': () =>
        new Response(
          JSON.stringify(
            body('A gift card can only be removed.', {
              reason: 'quantity_fixed',
              lineKind: 'gift_card',
            }),
          ),
          { status: 400 },
        ),
    });
    const { adapter } = adapterWith(fetcher);

    const error = await adapter.updateItem('gift-line', 2).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CartRequestError);
    expect((error as CartRequestError).code).toBe('quantity_fixed');
    expect((error as CartRequestError).refusal).toEqual({ reason: 'quantity_fixed' });
    expect((error as CartRequestError).message).toBe('A gift card can only be removed.');
  });
});
