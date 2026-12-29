import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cartStore } from './cart-store';
import type {
  CartAdapter,
  CartAddInput,
  CartAddResult,
  CartLine,
  CartSnapshot,
} from './cart-types';
import { CartRequestError } from './cart-types';

function snapshot(lines: CartLine[]): CartSnapshot {
  return {
    id: 'cart',
    currency: 'USD',
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    subtotal: lines.reduce((n, l) => n + l.quantity * l.unitPrice, 0),
    checkoutUrl: '',
    lines,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const EMPTY = snapshot([]);

const GIFT: CartAddInput = {
  kind: 'gift-card',
  productId: 'gift-product',
  amountCents: 5000,
  recipientEmail: 'jo@example.com',
  display: { title: 'Gift card' },
};

const PACK: CartAddInput = {
  kind: 'configured-bundle',
  productVariationId: 'pack',
  choices: [
    { candidateVariationId: 'a', units: 1 },
    { candidateVariationId: 'b', units: 1 },
  ],
  expectedUnitPriceCents: 13500,
  display: { title: 'Holiday Pack' },
};

const serverGift = (id: string): CartLine => ({
  id,
  productId: 'gift-card',
  purchaseOptionId: 'gift-50',
  title: 'Gift card — $50',
  quantity: 1,
  unitPrice: 5000,
  giftCard: { amountCents: 5000, recipientEmail: 'jo@example.com' },
  quantityFixed: true,
});

const serverPack = (quantity = 1): CartLine => ({
  id: 'srv-pack',
  productId: '2026-holiday-pack',
  purchaseOptionId: 'pack',
  title: 'Holiday Pack',
  quantity,
  unitPrice: 13500,
  components: [
    { title: 'A', quantity: 1 },
    { title: 'B', quantity: 1 },
  ],
  configuration: {
    choices: [
      { candidateVariationId: 'b', units: 1 },
      { candidateVariationId: 'a', units: 1 },
    ],
    modifierIds: [],
  },
});

const refusal = (message = 'Finish choosing for Group 1.') =>
  new CartRequestError({
    code: 'configuration_refused',
    message,
    status: 400,
    reason: 'configuration_refused',
    refusal: {
      reason: 'configuration_refused',
      refusal: { reason: 'group_unsatisfied', groupId: 'g', groupName: 'Group 1' },
    },
  });

/** The add's outcome, caught at once so a rejection is never unhandled. */
function settle(add: Promise<CartSnapshot>) {
  return add.then(
    (cart) => ({ ok: true as const, cart }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

async function flush() {
  await Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function flushDebouncedCartWork() {
  await new Promise((resolve) => setTimeout(resolve, 650));
  await flush();
  await flush();
}

function stubAdapter(overrides: Partial<CartAdapter> = {}): CartAdapter {
  return {
    getCart: vi.fn(async () => EMPTY),
    addItem: vi.fn(async (): Promise<CartAddResult> => EMPTY),
    updateItem: vi.fn(async () => EMPTY),
    removeItem: vi.fn(async () => EMPTY),
    createCheckout: vi.fn(async () => ({ url: 'https://checkout.example' })),
    ...overrides,
  };
}

describe('cartStore: gift cards', () => {
  beforeEach(() => {
    cartStore.configure({ adapter: stubAdapter(), initialCart: null });
  });

  it('shows each card at once as its own line and settles when the platform has written it', async () => {
    const addItem = vi
      .fn()
      .mockResolvedValueOnce({ ...snapshot([serverGift('g1')]), addedLineId: 'g1' })
      .mockResolvedValueOnce({
        ...snapshot([serverGift('g1'), serverGift('g2')]),
        addedLineId: 'g2',
      });
    const getCart = async () => snapshot([serverGift('g1'), serverGift('g2')]);
    cartStore.configure({ adapter: stubAdapter({ addItem, getCart }), initialCart: EMPTY });

    const first = cartStore.addItem(GIFT);
    const second = cartStore.addItem(GIFT);
    expect(cartStore.getSnapshot().cart?.lines).toHaveLength(2);
    expect(cartStore.getSnapshot().cart?.lines.every((line) => line.quantityFixed)).toBe(true);

    await flushDebouncedCartWork();
    await expect(first).resolves.toMatchObject({ itemCount: 2 });
    await expect(second).resolves.toBeDefined();
    expect(addItem).toHaveBeenCalledTimes(2);
    expect(addItem.mock.calls[0]?.[0]).toEqual(GIFT);
    // Settled, each line takes the title the platform gave it.
    expect(cartStore.getSnapshot().cart?.lines.map((line) => line.title)).toEqual([
      'Gift card — $50',
      'Gift card — $50',
    ]);
  });

  it('takes a refused card back off the cart and rejects with the platform refusal', async () => {
    const refused = new CartRequestError({
      code: 'gift_card_refused',
      message: 'That gift card is no longer available.',
      status: 400,
      refusal: { reason: 'gift_card_not_found' },
    });
    cartStore.configure({
      adapter: stubAdapter({ addItem: vi.fn(async () => Promise.reject(refused)) }),
      initialCart: EMPTY,
    });

    const add = settle(cartStore.addItem(GIFT));
    expect(cartStore.getSnapshot().cart?.lines).toHaveLength(1);
    await flushDebouncedCartWork();

    expect(await add).toEqual({ ok: false, error: refused });
    const state = cartStore.getSnapshot();
    expect(state.cart?.lines).toHaveLength(0);
    expect(state.cart?.itemCount).toBe(0);
    expect(state.error).toMatchObject({
      code: 'gift_card_refused',
      message: 'That gift card is no longer available.',
      refusal: { reason: 'gift_card_not_found' },
    });
    expect(state.lineSync).toEqual({});
  });

  it('refuses a quantity change on a card without writing anything, and removes it at 0', async () => {
    const updateItem = vi.fn(async () => EMPTY);
    const removeItem = vi.fn(async () => EMPTY);
    cartStore.configure({
      adapter: stubAdapter({ updateItem, removeItem }),
      initialCart: snapshot([serverGift('g1')]),
    });

    await expect(cartStore.updateItem('g1', 2)).rejects.toMatchObject({
      code: 'quantity_fixed',
      refusal: { reason: 'quantity_fixed' },
    });
    expect(cartStore.getSnapshot().cart?.lines[0]?.quantity).toBe(1);

    await cartStore.updateItem('g1', 0);
    expect(cartStore.getSnapshot().cart?.lines).toHaveLength(0);
    await flushDebouncedCartWork();
    expect(updateItem).not.toHaveBeenCalled();
    expect(removeItem).toHaveBeenCalledWith('g1');
  });
});

describe('cartStore: configured bundles', () => {
  beforeEach(() => {
    cartStore.configure({ adapter: stubAdapter(), initialCart: null });
  });

  it('adopts the line the add wrote and keeps the caption the platform sent', async () => {
    const addItem = vi.fn(async () => ({ ...snapshot([serverPack()]), addedLineId: 'srv-pack' }));
    const removeItem = vi.fn(async () => EMPTY);
    const getCart = async () => snapshot([serverPack()]);
    const adapter = stubAdapter({ addItem, removeItem, getCart });
    cartStore.configure({ adapter, initialCart: EMPTY });

    const add = cartStore.addItem(PACK);
    await flushDebouncedCartWork();
    await expect(add).resolves.toBeDefined();

    const [line] = cartStore.getSnapshot().cart?.lines ?? [];
    expect(line?.components).toEqual([
      { title: 'A', quantity: 1 },
      { title: 'B', quantity: 1 },
    ]);
    expect(addItem).toHaveBeenCalledWith({ ...PACK, quantity: 1 });

    // Later edits address the server's line.
    await cartStore.removeItem(line?.id ?? '');
    await flushDebouncedCartWork();
    expect(removeItem).toHaveBeenCalledWith('srv-pack');
  });

  it('drops an answer that lands after the store was given a new adapter', async () => {
    let answer: (cart: CartAddResult) => void = () => {};
    const oldAdd = vi.fn(
      () =>
        new Promise<CartAddResult>((resolve) => {
          answer = resolve;
        }),
    );
    cartStore.configure({ adapter: stubAdapter({ addItem: oldAdd }), initialCart: EMPTY });
    const pack: CartAddInput = {
      ...PACK,
      display: { title: 'Pick a Pair', components: [{ title: 'Guess', quantity: 2 }] },
    };
    const add = settle(cartStore.addItem(pack));
    await flushDebouncedCartWork();
    expect(oldAdd).toHaveBeenCalledTimes(1);

    // CartRuntime reconfigures on navigation: same cart shown, new adapter.
    const removeItem = vi.fn(async () => EMPTY);
    cartStore.configure({ adapter: stubAdapter({ removeItem }) });
    expect((await add).ok).toBe(false);

    answer({ ...snapshot([serverPack()]), addedLineId: 'srv-pack' });
    await flush();
    await flush();

    const [line] = cartStore.getSnapshot().cart?.lines ?? [];
    expect(line?.title).toBe('Pick a Pair');
    expect(line?.components).toEqual([{ title: 'Guess', quantity: 2 }]);

    // The old answer's line id was never adopted: nothing addresses it.
    await cartStore.removeItem(line?.id ?? '');
    await flushDebouncedCartWork();
    expect(removeItem).not.toHaveBeenCalledWith('srv-pack');
  });

  it('joins an equal choice onto the line already in the cart', async () => {
    const updateItem = vi.fn(async () => snapshot([serverPack(2)]));
    const addItem = vi.fn(async (): Promise<CartAddResult> => EMPTY);
    cartStore.configure({
      adapter: stubAdapter({ addItem, updateItem }),
      initialCart: snapshot([serverPack()]),
    });

    const add = cartStore.addItem(PACK);
    expect(cartStore.getSnapshot().cart?.lines).toHaveLength(1);
    expect(cartStore.getSnapshot().cart?.lines[0]?.quantity).toBe(2);
    await flushDebouncedCartWork();

    await expect(add).resolves.toBeDefined();
    expect(addItem).not.toHaveBeenCalled();
    expect(updateItem).toHaveBeenCalledWith('srv-pack', 2);
  });

  it('starts another line for a different choice', () => {
    cartStore.configure({
      adapter: stubAdapter({ addItem: () => new Promise(() => {}) }),
      initialCart: snapshot([serverPack()]),
    });
    void settle(
      cartStore.addItem({
        ...PACK,
        choices: [{ candidateVariationId: 'a', units: 2 }],
      } as CartAddInput),
    );
    expect(cartStore.getSnapshot().cart?.lines).toHaveLength(2);
  });

  it('rolls a refused add back to the quantity the line had', async () => {
    const updateItem = vi.fn(async () =>
      Promise.reject(refusal('This choice is no longer offered.')),
    );
    cartStore.configure({
      adapter: stubAdapter({ updateItem, getCart: async () => snapshot([serverPack()]) }),
      initialCart: snapshot([serverPack()]),
    });

    const add = settle(cartStore.addItem(PACK));
    expect(cartStore.getSnapshot().cart?.lines[0]?.quantity).toBe(2);
    await flushDebouncedCartWork();

    expect(await add).toMatchObject({
      ok: false,
      error: { message: 'This choice is no longer offered.' },
    });
    const state = cartStore.getSnapshot();
    expect(state.cart?.lines[0]?.quantity).toBe(1);
    expect(state.error?.message).toBe('This choice is no longer offered.');
    expect(state.lineSync).toEqual({});
  });

  it('removes a refused new line and shows the platform message verbatim', async () => {
    cartStore.configure({
      adapter: stubAdapter({ addItem: vi.fn(async () => Promise.reject(refusal())) }),
      initialCart: EMPTY,
    });

    const add = settle(cartStore.addItem(PACK));
    await flushDebouncedCartWork();

    const outcome = await add;
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.error).toBeInstanceOf(CartRequestError);
    expect(cartStore.getSnapshot().cart?.lines).toEqual([]);
    expect(cartStore.getSnapshot().error).toMatchObject({
      code: 'configuration_refused',
      message: 'Finish choosing for Group 1.',
      refusal: {
        reason: 'configuration_refused',
        refusal: { reason: 'group_unsatisfied', groupId: 'g', groupName: 'Group 1' },
      },
    });
  });

  it('settles an add the shopper removed before it was sent, without sending it', async () => {
    const addItem = vi.fn(async (): Promise<CartAddResult> => EMPTY);
    cartStore.configure({ adapter: stubAdapter({ addItem }), initialCart: EMPTY });

    const add = cartStore.addItem(PACK);
    const id = cartStore.getSnapshot().cart?.lines[0]?.id ?? '';
    await cartStore.removeItem(id);
    await flushDebouncedCartWork();

    await expect(add).resolves.toMatchObject({ lines: [] });
    expect(addItem).not.toHaveBeenCalled();
  });
});

describe('cartStore: product adds are unchanged', () => {
  it('still resolves a product add at once', async () => {
    const gate = new Promise<CartAddResult>(() => {});
    cartStore.configure({ adapter: stubAdapter({ addItem: () => gate }), initialCart: EMPTY });
    await expect(
      cartStore.addItem({
        productId: 'cab',
        purchaseOptionId: 'v-cab',
        display: { unitPrice: 4500 },
      }),
    ).resolves.toMatchObject({ itemCount: 1 });
  });
});
