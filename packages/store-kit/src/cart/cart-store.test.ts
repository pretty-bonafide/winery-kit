import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markPageSignedOut, resetPageSignOutForTests } from '../storefront-api/page-sign-out';
import { DEFAULT_UTM_STORAGE_KEY } from '../utm/storage';
import { cartStore } from './cart-store';
import type {
  AddToCartInput,
  CartAdapter,
  CartLine,
  CartPromotionView,
  CartSnapshot,
} from './cart-types';
import { CartRequestError } from './cart-types';
import { createStorefrontApiCartAdapter } from './storefront-api-cart-adapter';

function snapshot(id: string, lines: CartLine[]): CartSnapshot {
  return {
    id,
    currency: 'USD',
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    subtotal: lines.reduce((n, l) => n + l.quantity * l.unitPrice, 0),
    checkoutUrl: '',
    lines,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const EMPTY = snapshot('cart', []);

const cab: AddToCartInput = {
  productId: 'p-cab',
  purchaseOptionId: 'v-cab',
  quantity: 1,
  display: { title: '2022 Cabernet', unitPrice: 4500, imageUrl: 'cab.jpg' },
};
const OPTIMISTIC_CAB_ID = 'opt:purchaseOption:v-cab';
// A server cart that names the cab line with its real (server) id.
const serverCabCart = snapshot('cart', [
  {
    id: 'srv-1',
    productId: 'p-cab',
    purchaseOptionId: 'v-cab',
    title: '2022 Cabernet',
    quantity: 1,
    unitPrice: 4500,
  },
]);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
    addItem: vi.fn(async () => serverCabCart),
    updateItem: vi.fn(async () => EMPTY),
    removeItem: vi.fn(async () => EMPTY),
    createCheckout: vi.fn(async () => ({ url: 'https://checkout.example' })),
    ...overrides,
  };
}

/** Every answer is the cart as it is stored. */
function storedAdapter(cart: CartSnapshot, overrides: Partial<CartAdapter> = {}) {
  const answer = async () => cart;
  return stubAdapter({ getCart: answer, addItem: answer, updateItem: answer, ...overrides });
}

describe('cartStore — local-first', () => {
  beforeEach(() => {
    // Reset module state: configuring with an adapter clears in-flight bookkeeping.
    cartStore.configure({ adapter: stubAdapter(), initialCart: null });
  });

  it('applies an add to local state immediately without publishing background sync as busy', () => {
    const gate = deferred<CartSnapshot>();
    cartStore.configure({
      adapter: stubAdapter({ addItem: () => gate.promise }),
      initialCart: EMPTY,
    });

    void cartStore.addItem(cab);

    const s = cartStore.getSnapshot();
    expect(s.cart?.lines).toHaveLength(1);
    expect(s.cart?.lines[0].id).toBe(OPTIMISTIC_CAB_ID);
    expect(s.cart?.itemCount).toBe(1);
    expect(s.isSidebarOpen).toBe(true);
    expect(s.isMutating).toBe(false);
    expect(s.lineSync[OPTIMISTIC_CAB_ID]).toBeUndefined();
  });

  it('shows the platform’s cart once an add is written: the line keeps its id', async () => {
    const [line] = serverCabCart.lines;
    const other = { id: 'other', productId: 'p-2', title: 'Rosé', quantity: 9, unitPrice: 100 };
    const serverCart = snapshot('cart', [line, other]);
    cartStore.configure({ adapter: storedAdapter(serverCart), initialCart: EMPTY });

    await cartStore.addItem(cab);
    await flushDebouncedCartWork();

    const s = cartStore.getSnapshot();
    expect(s.cart?.lines.map(({ id }) => id)).toEqual([OPTIMISTIC_CAB_ID, 'other']);
    expect(s.isMutating).toBe(false);
  });

  it('captions a just-added bundle with what the server says it holds, keeping the local line', async () => {
    const components = [
      { title: '2024 Roussanne', quantity: 3 },
      { title: '2024 Garnacha', quantity: 3 },
    ];
    const serverCart = snapshot('cart', [
      {
        id: 'srv-1',
        productId: 'p-cab',
        purchaseOptionId: 'v-cab',
        title: '2022 Cabernet',
        quantity: 1,
        unitPrice: 4500,
        components,
      },
    ]);
    cartStore.configure({
      adapter: storedAdapter(serverCart),
      initialCart: EMPTY,
    });

    await cartStore.addItem(cab);
    await flushDebouncedCartWork();

    const s = cartStore.getSnapshot();
    expect(s.cart?.lines).toHaveLength(1);
    expect(s.cart?.lines[0].id).toBe(OPTIMISTIC_CAB_ID);
    expect(s.cart?.lines[0].components).toEqual(components);
  });

  it("replaces the add's guessed caption with the platform's once it answers", async () => {
    const serverComponents = [{ title: '2022 Syrah 750 mL bottle', quantity: 3 }];
    cartStore.configure({
      adapter: storedAdapter(
        snapshot('cart', [{ ...serverCabCart.lines[0], components: serverComponents }]),
      ),
      initialCart: EMPTY,
    });

    await cartStore.addItem({
      ...cab,
      display: { ...cab.display, components: [{ title: '2022 Syrah \u2014 750', quantity: 3 }] },
    });
    expect(cartStore.getSnapshot().cart?.lines[0].components).toEqual([
      { title: '2022 Syrah \u2014 750', quantity: 3 },
    ]);
    await flushDebouncedCartWork();

    const [line] = cartStore.getSnapshot().cart?.lines ?? [];
    expect(line?.id).toBe(OPTIMISTIC_CAB_ID);
    expect(line?.components).toEqual(serverComponents);
  });

  it("keeps a product line's CMS title when the platform names it otherwise", async () => {
    cartStore.configure({
      adapter: storedAdapter(
        snapshot('cart', [{ ...serverCabCart.lines[0], title: '2022 Cabernet 750 mL bottle' }]),
      ),
      initialCart: EMPTY,
    });

    await cartStore.addItem(cab);
    await flushDebouncedCartWork();

    expect(cartStore.getSnapshot().cart?.lines[0]?.title).toBe('2022 Cabernet');
  });

  it("keeps the add's caption when the platform's line has none", async () => {
    cartStore.configure({
      adapter: storedAdapter(serverCabCart),
      initialCart: EMPTY,
    });
    const caption = [{ title: '2022 Syrah \u2014 750', quantity: 3 }];

    await cartStore.addItem({ ...cab, display: { ...cab.display, components: caption } });
    await flushDebouncedCartWork();

    expect(cartStore.getSnapshot().cart?.lines[0].components).toEqual(caption);
  });

  it('leaves a reset cart alone when a bundle add answers after the reset', async () => {
    const gate = deferred<CartSnapshot>();
    cartStore.configure({
      adapter: stubAdapter({ addItem: () => gate.promise }),
      initialCart: EMPTY,
    });
    void cartStore.addItem(cab);
    await flushDebouncedCartWork();

    cartStore.configure({ adapter: stubAdapter(), initialCart: null });
    gate.resolve(
      snapshot('cart', [
        {
          id: 'srv-1',
          productId: 'p-cab',
          purchaseOptionId: 'v-cab',
          title: '2022 Cabernet',
          quantity: 1,
          unitPrice: 4500,
          components: [{ title: '2024 Roussanne', quantity: 3 }],
        },
      ]),
    );
    await flush();
    await flush();

    expect(cartStore.getSnapshot().cart).toBeNull();
  });

  it('takes promotions from the cart an adapter without quotes reads', async () => {
    const serverCart = {
      ...serverCabCart,
      promotions: [
        {
          id: 'promo_free_ship',
          title: 'Free shipping',
          applied: false,
          nudge: 'Add $20.00 more for FREE ground shipping',
          progress: 0.6,
        },
      ],
    };
    cartStore.configure({
      adapter: storedAdapter(serverCart),
      initialCart: EMPTY,
    });

    await cartStore.addItem(cab);
    await flushDebouncedCartWork();

    expect(cartStore.getSnapshot().cart?.lines[0].id).toBe(OPTIMISTIC_CAB_ID);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual(serverCart.promotions);
  });

  it('merges a local add into a seeded line when product ids differ but the purchase option matches', async () => {
    const start = snapshot('cart', [
      {
        id: 'srv-1',
        productId: 'slug-cab',
        sku: 'cab-750',
        title: '2022 Cabernet Bottle',
        quantity: 1,
        unitPrice: 4500,
      },
    ]);
    cartStore.configure({ adapter: stubAdapter(), initialCart: start });

    await cartStore.addItem({ ...cab, sku: 'cab-750' });

    const s = cartStore.getSnapshot();
    expect(s.cart?.lines).toHaveLength(1);
    expect(s.cart?.lines[0]).toMatchObject({ id: 'srv-1', quantity: 2 });
  });

  it('adds a different variation of a seeded product as a new line, not a quantity bump', async () => {
    const start = snapshot('cart', [
      {
        id: 'srv-navy',
        productId: 'paso-hat',
        purchaseOptionId: 'var-navy',
        variantId: 'var-navy',
        title: 'Anniversary Logo Hat — Navy + Mesh',
        quantity: 1,
        unitPrice: 3200,
      },
    ]);
    const black = { ...start.lines[0], id: 'srv-black', purchaseOptionId: 'var-black' };
    const cart = snapshot('cart', [...start.lines, { ...black, variantId: 'var-black' }]);
    const adapter = storedAdapter(cart, { updateItem: vi.fn(), addItem: vi.fn(async () => cart) });
    cartStore.configure({ adapter, initialCart: start });

    await cartStore.addItem({
      productId: 'paso-hat',
      purchaseOptionId: 'var-black',
      variantId: 'var-black',
      quantity: 1,
      display: { title: 'Anniversary Logo Hat — Black', unitPrice: 3200 },
    });
    await flushDebouncedCartWork();

    const lines = cartStore.getSnapshot().cart?.lines ?? [];
    expect(lines.map((line) => [line.id, line.quantity])).toEqual([
      ['srv-navy', 1],
      ['opt:purchaseOption:var-black', 1],
    ]);
    expect(adapter.updateItem).not.toHaveBeenCalled();
    expect(adapter.addItem).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseOptionId: 'var-black' }),
    );
  });

  it('keeps a failed optimistic add visible and marks it unsynced', async () => {
    const confirmed = snapshot('cart', [
      { id: 'kept', productId: 'p-keep', title: 'Kept', quantity: 1, unitPrice: 2000 },
    ]);
    const addItem = vi.fn(async () => {
      throw new CartRequestError({ code: 'item_unavailable', message: 'nope' });
    });
    cartStore.configure({
      adapter: storedAdapter(confirmed, { addItem }),
      initialCart: confirmed,
    });

    await cartStore.addItem(cab);
    await flushDebouncedCartWork();

    const s = cartStore.getSnapshot();
    expect(addItem).toHaveBeenCalledOnce();
    expect(s.cart?.lines.map((l) => l.id).sort()).toEqual(['kept', OPTIMISTIC_CAB_ID].sort());
    expect(s.error?.code).toBe('item_unavailable');
    expect(s.lineSync[OPTIMISTIC_CAB_ID]).toMatchObject({
      status: 'failed',
      error: { code: 'item_unavailable' },
    });
    expect(s.isMutating).toBe(false);
  });

  it('debounces a burst of quantity updates into the latest write', async () => {
    const start = snapshot('cart', [
      { id: 'L1', productId: 'p1', title: 'Wine', quantity: 1, unitPrice: 1000 },
    ]);
    const updateItem = vi.fn(async () => EMPTY);
    cartStore.configure({
      adapter: storedAdapter(snapshot('cart', [{ ...start.lines[0], quantity: 4 }]), {
        updateItem,
      }),
      initialCart: start,
    });

    void cartStore.updateItem('L1', 2);
    void cartStore.updateItem('L1', 3);
    void cartStore.updateItem('L1', 4);

    // Local state reflects the latest tap instantly.
    expect(cartStore.getSnapshot().cart?.lines[0].quantity).toBe(4);
    expect(cartStore.getSnapshot().isMutating).toBe(false);
    expect(cartStore.getSnapshot().lineSync.L1).toBeUndefined();

    await flushDebouncedCartWork();

    const quantitiesSent = updateItem.mock.calls.map((call) => call[1]);
    expect(quantitiesSent).toEqual([4]);
    expect(cartStore.getSnapshot().cart?.lines[0].quantity).toBe(4);
    expect(cartStore.getSnapshot().isMutating).toBe(false);
  });

  it('addresses the real server id for edits made after an add resolves', async () => {
    const updateItem = vi.fn(async () => EMPTY);
    cartStore.configure({
      adapter: storedAdapter(serverCabCart, { updateItem }),
      initialCart: EMPTY,
    });

    await cartStore.addItem(cab);
    await flushDebouncedCartWork(); // optimistic id adopted → 'srv-1'
    void cartStore.updateItem(OPTIMISTIC_CAB_ID, 3);
    await flushDebouncedCartWork();

    expect(updateItem).toHaveBeenCalledWith('srv-1', 3);
  });

  it('defers an edit on a not-yet-acknowledged line until the add resolves', async () => {
    const gate = deferred<CartSnapshot>();
    const addItem = vi.fn(() => gate.promise);
    const updateItem = vi.fn(async () => EMPTY);
    cartStore.configure({ adapter: stubAdapter({ addItem, updateItem }), initialCart: EMPTY });

    void cartStore.addItem(cab);
    void cartStore.updateItem(OPTIMISTIC_CAB_ID, 5); // line not acknowledged yet
    await flush();

    expect(cartStore.getSnapshot().cart?.lines[0].quantity).toBe(5); // local applied
    expect(updateItem).not.toHaveBeenCalled(); // but no remote write yet

    await flushDebouncedCartWork();
    expect(addItem).toHaveBeenCalledWith({ ...cab, quantity: 5 });
    expect(updateItem).not.toHaveBeenCalled();

    gate.resolve(serverCabCart);
    await flush();

    expect(updateItem).not.toHaveBeenCalled();
  });

  it('takes the cart as the platform has it on a read, keeping the shown lines’ ids and titles', async () => {
    const rose = { id: 'srv-2', productId: 'p-rose', title: 'Rosé', quantity: 1, unitPrice: 2000 };
    const [line] = serverCabCart.lines;
    const elsewhere = snapshot('cart', [
      rose,
      { ...line, title: 'Cabernet, 750 mL', quantity: 2, unitPrice: 4000 },
    ]);
    const getCart = vi.fn(async () => elsewhere);
    cartStore.configure({ adapter: stubAdapter({ getCart }), initialCart: EMPTY });
    await cartStore.addItem(cab);
    await flushDebouncedCartWork();
    expect(getCart).toHaveBeenCalledOnce();

    const { cart } = cartStore.getSnapshot();
    expect(cart?.lines).toEqual([
      expect.objectContaining({
        id: OPTIMISTIC_CAB_ID,
        title: '2022 Cabernet',
        imageUrl: 'cab.jpg',
        quantity: 2,
        unitPrice: 4000,
      }),
      rose,
    ]);
    expect(cart).toMatchObject({ itemCount: 3, subtotal: 10000 });
  });

  it('a wine that is gone from the platform’s cart goes, and is added anew afterwards', async () => {
    const addItem = vi.fn(async () => serverCabCart);
    const adapter = stubAdapter({ addItem });
    cartStore.configure({ adapter, initialCart: EMPTY });
    await cartStore.addItem(cab);
    await flushDebouncedCartWork();
    await cartStore.refresh();
    expect(cartStore.getSnapshot().cart?.lines).toEqual([]);

    await cartStore.addItem(cab);
    await flushDebouncedCartWork();
    expect(addItem).toHaveBeenCalledTimes(2);
    expect(adapter.updateItem).not.toHaveBeenCalled();
  });

  it('an edit made while the cart is read wins, and the cart is read again once it is written', async () => {
    const line = { ...serverCabCart.lines[0], unitPrice: 4000 };
    const cartOf = (quantity: number) => snapshot('cart', [{ ...line, quantity }]);
    const first = deferred<CartSnapshot>();
    const getCart = vi
      .fn<() => Promise<CartSnapshot>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(cartOf(3));
    const updateItem = vi.fn(async () => cartOf(3));
    cartStore.configure({ adapter: stubAdapter({ getCart, updateItem }), initialCart: cartOf(1) });

    const read = cartStore.refresh();
    void cartStore.updateItem('srv-1', 3);
    first.resolve(cartOf(1));
    await read;
    expect(cartStore.getSnapshot().cart?.itemCount).toBe(3);

    await flushDebouncedCartWork();
    expect(getCart).toHaveBeenCalledTimes(2);
    expect(cartStore.getSnapshot().cart).toMatchObject({ itemCount: 3, subtotal: 12000 });
  });

  it('a read overtaken by a change is dropped whole, also when it lands last', async () => {
    const line = { ...serverCabCart.lines[0], unitPrice: 4200, quantity: 2 };
    const old = deferred<CartSnapshot>();
    const getCart = vi
      .fn<() => Promise<CartSnapshot>>()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue(snapshot('cart', [line]));
    cartStore.configure({ adapter: stubAdapter({ getCart }), initialCart: serverCabCart });

    const read = cartStore.refresh();
    void cartStore.updateItem('srv-1', 2);
    await flushDebouncedCartWork();
    expect(cartStore.getSnapshot().cart).toMatchObject({ itemCount: 2, subtotal: 8400 });

    old.resolve(snapshot('cart', [{ ...line, unitPrice: 4000, quantity: 1 }]));
    await read;
    await flush();
    expect(cartStore.getSnapshot().cart).toMatchObject({ itemCount: 2, subtotal: 8400 });
    expect(getCart).toHaveBeenCalledTimes(2);
  });

  it('the answer to one change reprices no other line; one read follows the last change', async () => {
    const cartAt = (unitPrice: number) =>
      snapshot('cart', [
        { id: 'L1', productId: 'p1', title: 'Wine', quantity: 2, unitPrice },
        { id: 'L2', productId: 'p2', title: 'Rosé', quantity: 2, unitPrice },
      ]);
    const first = deferred<CartSnapshot>();
    const second = deferred<CartSnapshot>();
    const last = deferred<CartSnapshot>();
    const getCart = vi.fn(() => last.promise);
    const updateItem = (id: string) => (id === 'L1' ? first.promise : second.promise);
    cartStore.configure({
      adapter: stubAdapter({ getCart, updateItem }),
      initialCart: cartAt(1000),
    });
    const prices = () => cartStore.getSnapshot().cart?.lines.map((line) => line.unitPrice);

    void cartStore.updateItem('L1', 2);
    void cartStore.updateItem('L2', 2);
    await flushDebouncedCartWork();
    second.resolve(cartAt(1200));
    await flush();
    expect(getCart).not.toHaveBeenCalled();
    first.resolve(cartAt(900));
    await flush();
    expect(prices()).toEqual([1000, 1000]);

    last.resolve(cartAt(1200));
    await flush();
    expect(prices()).toEqual([1200, 1200]);
    expect(getCart).toHaveBeenCalledOnce();
  });

  for (const status of [200, 404])
    it(`a read (${status}) of a cart another tab has replaced is not shown: the new one is`, async () => {
      const answers = { a: deferred<Response>(), b: deferred<Response>() };
      const body = (id: string) => ({
        id,
        items: [{ id, productVariationId: id, name: id, quantity: 1, listPrice: 100, price: 100 }],
      });
      vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
        JSON.stringify([...new Headers(init.headers)]).includes('cart-a')
          ? answers.a.promise
          : answers.b.promise,
      );
      let token: string | null = 'cart-a';
      const adapter = createStorefrontApiCartAdapter({
        baseUrl: 'https://store.example.com/api/public/v1',
        publishableKey: 'pk_test',
        tokenStorage: {
          getCartToken: () => token,
          setCartToken: (next) => {
            token = next;
          },
          clearCartToken: () => {
            token = null;
          },
        },
      });
      cartStore.configure({ adapter, initialCart: null });

      const read = cartStore.refresh();
      token = 'cart-b';
      answers.a.resolve(Response.json(status === 200 ? body('old') : {}, { status }));
      await flush();
      expect(cartStore.getSnapshot()).toMatchObject({ cart: null, isLoading: true });
      answers.b.resolve(Response.json(body('new')));
      await read;
      expect(cartStore.getSnapshot().cart?.lines.map((line) => line.id)).toEqual(['new']);
      expect(token).toBe('cart-b');
      vi.unstubAllGlobals();
    });

  it('a later read that fails changes nothing', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const getCart = async () => Promise.reject(new Error('down'));
    cartStore.configure({ adapter: stubAdapter({ getCart }), initialCart: serverCabCart });
    await cartStore.refresh();
    expect(cartStore.getSnapshot()).toMatchObject({ cart: serverCabCart, error: null });
    expect(logged).toHaveBeenCalledOnce();
    // Also on the next page, where the site configures the store again.
    cartStore.configure({ adapter: stubAdapter({ getCart }) });
    await cartStore.refresh();
    expect(cartStore.getSnapshot().cart?.subtotalFailed).toBeUndefined();
    logged.mockRestore();
  });

  const failed = (message: string) =>
    Promise.reject(new CartRequestError({ code: 'cart_request_failed', message }));
  const twoWines = (cab: number, rose: number, unitPrice = 1000) =>
    snapshot('cart', [
      { id: 'L1', productId: 'p1', title: 'Cabernet', quantity: cab, unitPrice },
      { id: 'L2', productId: 'p2', title: 'Rosé', quantity: rose, unitPrice: 2000 },
    ]);

  it('one failed change holds no other line back, and checkout opens once the cart is shown', async () => {
    const read = deferred<CartSnapshot>();
    const getCart = vi.fn(() => read.promise);
    const createCheckout = vi.fn(async () => ({ url: '#checkout' }));
    const updateItem = vi.fn(async (id: string) =>
      id === 'L2' ? failed('Only two left.') : twoWines(3, 2),
    );
    const adapter = stubAdapter({ getCart, updateItem, createCheckout });
    cartStore.configure({ adapter, initialCart: twoWines(1, 2) });
    void cartStore.updateItem('L1', 3);
    void cartStore.updateItem('L2', 5);
    await flushDebouncedCartWork();
    expect(cartStore.getSnapshot().lineSync.L2?.canCheckout).toBeUndefined();
    await expect(cartStore.checkout()).rejects.toThrow('Some cart changes could not be saved');

    read.resolve(twoWines(3, 2, 1200));
    await flush();
    const { cart, lineSync } = cartStore.getSnapshot();
    expect(cart?.lines.map((line) => [line.quantity, line.unitPrice])).toEqual([
      [3, 1200],
      [2, 2000],
    ]);
    expect(lineSync).toMatchObject({
      L2: { status: 'failed', error: { message: 'Only two left.' }, canCheckout: true },
    });
    expect(getCart).toHaveBeenCalledOnce();
    await cartStore.checkout();
    expect(createCheckout).toHaveBeenCalledOnce();
  });

  it('a failed add stays beside the cart that is read, and holds checkout back', async () => {
    const adapter = storedAdapter(twoWines(1, 2), { addItem: () => failed('Sold out.') });
    cartStore.configure({ adapter, initialCart: twoWines(1, 1) });
    await cartStore.addItem(cab);
    await flushDebouncedCartWork();
    await cartStore.refresh();
    const { cart, lineSync } = cartStore.getSnapshot();
    expect(cart?.lines.map((line) => [line.id, line.quantity])).toEqual([
      ['L1', 1],
      ['L2', 2],
      [OPTIMISTIC_CAB_ID, 1],
    ]);
    expect(lineSync[OPTIMISTIC_CAB_ID]).toMatchObject({ error: { message: 'Sold out.' } });
    await expect(cartStore.checkout()).rejects.toThrow('Some cart changes could not be saved');

    void cartStore.removeItem(OPTIMISTIC_CAB_ID);
    await flushDebouncedCartWork();
    expect(cartStore.getSnapshot().cart?.itemCount).toBe(3);
    await cartStore.checkout();
  });

  it('a failed change of a line that is gone from the store holds nothing back', async () => {
    const rose = snapshot('cart', [twoWines(1, 1).lines[1] as CartLine]);
    const adapter = storedAdapter(rose, { updateItem: () => failed('Not found.') });
    cartStore.configure({ adapter, initialCart: twoWines(1, 1) });
    void cartStore.updateItem('L1', 2);
    await flushDebouncedCartWork();
    expect(cartStore.getSnapshot().cart?.lines.map((line) => line.id)).toEqual(['L2']);
    await cartStore.checkout();
  });

  it('writes through `writeQuantity` when the adapter has it', async () => {
    const writeQuantity = vi.fn(async () => {});
    const adapter = stubAdapter({ writeQuantity, getCart: vi.fn(async () => twoWines(2, 1)) });
    cartStore.configure({ adapter, initialCart: twoWines(1, 1) });
    void cartStore.updateItem('L1', 2);
    void cartStore.removeItem('L2');
    await flushDebouncedCartWork();
    expect(writeQuantity.mock.calls).toEqual([
      ['L1', 2],
      ['L2', 0],
    ]);
    expect(adapter.updateItem).not.toHaveBeenCalled();
    expect(adapter.removeItem).not.toHaveBeenCalled();
    expect(adapter.getCart).toHaveBeenCalledOnce();
  });

  it('blocks checkout when a visible line failed to persist', async () => {
    const createCheckout = vi.fn(async () => ({ url: 'https://checkout.example' }));
    cartStore.configure({
      adapter: stubAdapter({
        addItem: async () => {
          throw new CartRequestError({ code: 'item_unavailable', message: 'nope' });
        },
        createCheckout,
      }),
      initialCart: EMPTY,
    });

    await cartStore.addItem(cab);
    await flushDebouncedCartWork();

    await expect(cartStore.checkout()).rejects.toThrow('Some cart changes could not be saved');
    expect(createCheckout).not.toHaveBeenCalled();
    expect(cartStore.getSnapshot().error?.code).toBe('cart_request_failed');
  });

  it('waits for pending writes before creating checkout', async () => {
    const start = snapshot('cart', [
      { id: 'L1', productId: 'p1', title: 'Wine', quantity: 1, unitPrice: 1000 },
    ]);
    const gate = deferred<CartSnapshot>();
    const updateItem = vi.fn(() => gate.promise);
    const createCheckout = vi.fn(async () => ({ url: 'https://checkout.example' }));
    cartStore.configure({
      adapter: stubAdapter({ updateItem, createCheckout }),
      initialCart: start,
    });

    void cartStore.updateItem('L1', 2);
    const checkoutPromise = cartStore.checkout();
    await flush();

    expect(updateItem).toHaveBeenCalledWith('L1', 2);
    expect(createCheckout).not.toHaveBeenCalled();

    gate.resolve(
      snapshot('cart', [
        { id: 'L1', productId: 'p1', title: 'Wine', quantity: 2, unitPrice: 1000 },
      ]),
    );
    await checkoutPromise;

    expect(createCheckout).toHaveBeenCalledTimes(1);
  });

  it('marks failed quantity writes and clears the failure on the next edit', async () => {
    const start = snapshot('cart', [
      { id: 'L1', productId: 'p1', title: 'Wine', quantity: 1, unitPrice: 1000 },
    ]);
    const updateItem = vi
      .fn()
      .mockRejectedValueOnce(new CartRequestError({ code: 'invalid_quantity', message: 'nope' }))
      .mockResolvedValue(EMPTY);
    cartStore.configure({ adapter: storedAdapter(start, { updateItem }), initialCart: start });

    void cartStore.updateItem('L1', 3);
    await flushDebouncedCartWork();

    // The line shows what the store has, beside its message.
    expect(cartStore.getSnapshot().cart?.lines[0].quantity).toBe(1);
    expect(cartStore.getSnapshot().lineSync.L1?.status).toBe('failed');

    void cartStore.updateItem('L1', 4);
    expect(cartStore.getSnapshot().lineSync.L1).toBeUndefined();
    await flushDebouncedCartWork();

    expect(cartStore.getSnapshot().lineSync.L1).toBeUndefined();
    expect(updateItem.mock.calls.map((call) => call[1])).toEqual([3, 4]);
  });

  it('ignores a stale in-flight failure when a newer quantity is queued', async () => {
    const start = snapshot('cart', [
      { id: 'L1', productId: 'p1', title: 'Wine', quantity: 1, unitPrice: 1000 },
    ]);
    const first = deferred<CartSnapshot>();
    const updateItem = vi.fn((_, quantity) => {
      if (quantity === 2) return first.promise;
      return Promise.resolve(EMPTY);
    });
    const stored = snapshot('cart', [{ ...start.lines[0], quantity: 4 }]);
    cartStore.configure({ adapter: storedAdapter(stored, { updateItem }), initialCart: start });

    void cartStore.updateItem('L1', 2);
    await flushDebouncedCartWork();
    expect(updateItem).toHaveBeenCalledWith('L1', 2);

    void cartStore.updateItem('L1', 4);
    first.reject(new CartRequestError({ code: 'invalid_quantity', message: 'stale failure' }));
    await flushDebouncedCartWork();

    expect(updateItem.mock.calls.map((call) => call[1])).toEqual([2, 4]);
    expect(cartStore.getSnapshot().cart?.lines[0].quantity).toBe(4);
    expect(cartStore.getSnapshot().lineSync.L1).toBeUndefined();
    expect(cartStore.getSnapshot().error).toBeNull();
  });

  const status = (code: number) => ({ code: 'cart_request_failed', status: code }) as const;
  it.each([
    ['no connection', new TypeError('Failed to fetch'), "This change wasn't saved. Try again."],
    [
      'a server error',
      new CartRequestError({ ...status(500), message: 'Internal server error' }),
      "This change wasn't saved. Try again.",
    ],
    [
      'a message the kit made up',
      new CartRequestError({ ...status(400), message: 'Status 400.', isTechnical: true }),
      "This change wasn't saved. Try again.",
    ],
    [
      'the text of an adapter of the site',
      new CartRequestError({ ...status(422), message: 'Only two left.' }),
      'Only two left.',
    ],
  ])('says why a change failed: %s', async (_what, error, message) => {
    const start = twoWines(1, 1);
    const adapter = storedAdapter(start, { updateItem: () => Promise.reject(error) });
    cartStore.configure({ adapter, initialCart: start });
    void cartStore.updateItem('L1', 3);
    await flushDebouncedCartWork();
    expect(cartStore.getSnapshot()).toMatchObject({
      error: { message },
      lineSync: { L1: { error: { message } } },
    });
  });

  it('restores a removed line when the remote delete fails', async () => {
    const start = snapshot('cart', [
      { id: 'L1', productId: 'p1', title: 'Wine', quantity: 1, unitPrice: 1000 },
    ]);
    cartStore.configure({
      adapter: storedAdapter(start, {
        removeItem: async () => {
          throw new CartRequestError({ code: 'cart_request_failed', message: 'delete failed' });
        },
      }),
      initialCart: start,
    });

    void cartStore.removeItem('L1');
    expect(cartStore.getSnapshot().cart?.lines).toHaveLength(0);

    await flushDebouncedCartWork();

    expect(cartStore.getSnapshot().cart?.lines[0]).toMatchObject({ id: 'L1', quantity: 1 });
    expect(cartStore.getSnapshot().lineSync.L1).toMatchObject({
      status: 'failed',
      error: { code: 'cart_request_failed' },
    });
  });
});

describe('cartStore — lazy promotion quote', () => {
  const FREE_SHIP = {
    id: 'promo_free_ship',
    title: 'Free shipping',
    applied: false,
    nudge: 'Add $20.00 more for FREE ground shipping',
    progress: 0.6,
  };
  const SPRING = { id: 'promo_spring', title: 'Spring Sale', applied: true };
  const L1 = snapshot('cart', [
    { id: 'L1', productId: 'p1', title: 'Wine', quantity: 1, unitPrice: 1000 },
  ]);

  beforeEach(() => {
    cartStore.closeSidebar();
    cartStore.configure({ adapter: stubAdapter(), initialCart: null });
  });

  it('does not quote on the boot refresh, and the cart renders without it', async () => {
    const getPromotions = vi.fn(async () => [FREE_SHIP]);
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions }),
      initialCart: null,
    });

    await cartStore.refresh();
    await flush();

    expect(cartStore.getSnapshot().cart?.itemCount).toBe(1);
    expect(getPromotions).not.toHaveBeenCalled();
  });

  it('quotes once when the sheet opens on a cart with lines', async () => {
    const getPromotions = vi.fn(async () => [FREE_SHIP]);
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions }),
      initialCart: L1,
    });

    cartStore.openSidebar();
    cartStore.openSidebar(); // a second open while the quote is in flight
    await flush();

    expect(getPromotions).toHaveBeenCalledTimes(1);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([FREE_SHIP]);

    // Reopening reads the cart and its quote again.
    cartStore.closeSidebar();
    cartStore.openSidebar();
    await flush();
    expect(getPromotions).toHaveBeenCalledTimes(2);
  });

  it('quotes after the boot read when the sheet was opened while loading', async () => {
    const load = deferred<CartSnapshot>();
    const getPromotions = vi.fn(async () => [FREE_SHIP]);
    cartStore.configure({
      adapter: stubAdapter({ getCart: () => load.promise, getPromotions }),
      initialCart: null,
    });

    void cartStore.refresh();
    cartStore.openSidebar();
    expect(getPromotions).not.toHaveBeenCalled();

    load.resolve(L1);
    await flush();

    expect(getPromotions).toHaveBeenCalledTimes(1);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([FREE_SHIP]);
  });

  it('never quotes an empty cart', async () => {
    const getPromotions = vi.fn(async () => [FREE_SHIP]);
    cartStore.configure({ adapter: stubAdapter({ getPromotions }), initialCart: EMPTY });

    cartStore.openSidebar();
    await flush();

    expect(getPromotions).not.toHaveBeenCalled();
  });

  it('clears promotions without quoting when the last line is removed', async () => {
    const getPromotions = vi.fn(async () => [FREE_SHIP]);
    cartStore.configure({ adapter: stubAdapter({ getPromotions }), initialCart: L1 });
    cartStore.openSidebar();
    await flush();
    expect(getPromotions).toHaveBeenCalledTimes(1);

    void cartStore.removeItem('L1');
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([]);
    await flushDebouncedCartWork();

    expect(getPromotions).toHaveBeenCalledTimes(1);
  });

  it('re-quotes after a write settles only while the sheet is open', async () => {
    const getPromotions = vi.fn(async () => [FREE_SHIP]);
    const updateItem = vi.fn(async () => L1);
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions, updateItem }),
      initialCart: L1,
    });

    // Sheet closed: the write goes through, no quote.
    void cartStore.updateItem('L1', 2);
    await flushDebouncedCartWork();
    expect(updateItem).toHaveBeenCalledTimes(1);
    expect(getPromotions).not.toHaveBeenCalled();

    // Opening quotes the changed cart once.
    cartStore.openSidebar();
    await flush();
    expect(getPromotions).toHaveBeenCalledTimes(1);

    // Sheet open: a write that settles re-quotes once, not per tap.
    void cartStore.updateItem('L1', 3);
    void cartStore.updateItem('L1', 4);
    expect(getPromotions).toHaveBeenCalledTimes(1); // not while the write is pending
    await flushDebouncedCartWork();
    expect(updateItem).toHaveBeenCalledTimes(2);
    expect(getPromotions).toHaveBeenCalledTimes(2);
  });

  it('a failed write is followed by the cart and its quote too', async () => {
    const getPromotions = vi.fn(async () => [FREE_SHIP]);
    const updateItem = vi
      .fn<CartAdapter['updateItem']>()
      .mockRejectedValueOnce(new CartRequestError({ code: 'invalid_quantity', message: 'no' }))
      .mockResolvedValue(L1);
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions, updateItem }),
      initialCart: L1,
    });
    cartStore.openSidebar();
    await flush();
    expect(getPromotions).toHaveBeenCalledTimes(1);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([FREE_SHIP]);

    void cartStore.updateItem('L1', 5);
    await flushDebouncedCartWork();
    expect(cartStore.getSnapshot().lineSync.L1).toMatchObject({ status: 'failed' });
    expect(getPromotions).toHaveBeenCalledTimes(2);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([FREE_SHIP]);

    void cartStore.updateItem('L1', 2);
    await flushDebouncedCartWork();
    expect(cartStore.getSnapshot().lineSync.L1).toBeUndefined();
    expect(getPromotions).toHaveBeenCalledTimes(3);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([FREE_SHIP]);
  });

  it('quotes once after an add (which opens the sheet) is acknowledged', async () => {
    const getPromotions = vi.fn(async () => [SPRING]);
    cartStore.configure({ adapter: stubAdapter({ getPromotions }), initialCart: EMPTY });

    await cartStore.addItem(cab);
    expect(cartStore.getSnapshot().isSidebarOpen).toBe(true);
    expect(getPromotions).not.toHaveBeenCalled();

    await flushDebouncedCartWork();
    expect(getPromotions).toHaveBeenCalledTimes(1);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([SPRING]);
  });

  it('discards a quote that lands after the cart changed; the newer cart brings its own', async () => {
    const first = deferred<CartPromotionView[]>();
    const second = deferred<CartPromotionView[]>();
    const getPromotions = vi
      .fn<() => Promise<CartPromotionView[]>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions, updateItem: async () => L1 }),
      initialCart: L1,
    });

    cartStore.openSidebar();
    expect(getPromotions).toHaveBeenCalledTimes(1);

    void cartStore.updateItem('L1', 2);
    await flushDebouncedCartWork();
    expect(getPromotions).toHaveBeenCalledTimes(2);

    first.resolve([FREE_SHIP]);
    await flush();
    expect(cartStore.getSnapshot().cart?.promotions ?? []).toEqual([]);
    expect(getPromotions).toHaveBeenCalledTimes(2);

    second.resolve([SPRING]);
    await flush();
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([SPRING]);
  });

  it('withholds a quoted saving from an edit until the quote for the edited cart lands', async () => {
    const SIX_OFF = { id: 'promo_six', title: '$6 off six bottles', applied: true };
    const requote = deferred<CartPromotionView[]>();
    const getPromotions = vi
      .fn<() => Promise<CartPromotionView[]>>()
      .mockResolvedValueOnce([{ ...SIX_OFF, savings: 600 }])
      .mockReturnValueOnce(requote.promise);
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions, updateItem: async () => L1 }),
      initialCart: L1,
    });
    cartStore.openSidebar();
    await flush();
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([{ ...SIX_OFF, savings: 600 }]);

    void cartStore.updateItem('L1', 5);
    // The write is pending: the name stays, the amount does not.
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([SIX_OFF]);

    await flushDebouncedCartWork();
    // The write settled and the new quote is in flight.
    expect(getPromotions).toHaveBeenCalledTimes(2);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([SIX_OFF]);

    requote.resolve([{ ...SIX_OFF, savings: 500 }]);
    await flush();
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([{ ...SIX_OFF, savings: 500 }]);
  });

  it('keeps a saving withheld while the quote for the edited cart never answers', async () => {
    const SIX_OFF = { id: 'promo_six', title: '$6 off six bottles', applied: true };
    const getPromotions = vi
      .fn<() => Promise<CartPromotionView[]>>()
      .mockResolvedValueOnce([{ ...SIX_OFF, savings: 600 }])
      .mockReturnValueOnce(new Promise<CartPromotionView[]>(() => {}));
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions, updateItem: async () => L1 }),
      initialCart: L1,
    });
    cartStore.openSidebar();
    await flush();

    void cartStore.updateItem('L1', 5);
    await flushDebouncedCartWork();
    await flush();

    expect(getPromotions).toHaveBeenCalledTimes(2);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([SIX_OFF]);
  });

  it('ignores a quote from a replaced adapter, and drops its promotions', async () => {
    const stale = deferred<CartPromotionView[]>();
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions: () => stale.promise }),
      initialCart: { ...L1, promotions: [SPRING] },
    });
    cartStore.openSidebar(); // adapter A's quote is now in flight

    const fresh = vi.fn(async () => [FREE_SHIP]);
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions: fresh }),
    });
    // The carried-over cart drops adapter A's promotions; adapter B quotes.
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([]);
    expect(fresh).toHaveBeenCalledTimes(1);

    stale.resolve([SPRING]);
    await flush();
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([FREE_SHIP]);
  });

  it('logs a failed quote, shows no promotions, and retries on the next open (no loop)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const getPromotions = vi
      .fn<() => Promise<CartPromotionView[]>>()
      .mockRejectedValueOnce(new CartRequestError({ code: 'cart_request_failed', message: '500' }))
      .mockResolvedValue([FREE_SHIP]);
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions }),
      initialCart: L1,
    });

    cartStore.openSidebar();
    await flush();
    await flush();
    expect(getPromotions).toHaveBeenCalledTimes(1);
    expect(cartStore.getSnapshot().cart?.promotions ?? []).toEqual([]);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('promotion quote failed'),
      expect.anything(),
    );

    cartStore.closeSidebar();
    cartStore.openSidebar();
    await flush();
    expect(getPromotions).toHaveBeenCalledTimes(2);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([FREE_SHIP]);
    consoleError.mockRestore();
  });

  it('drops promotions for an older cart while the sheet is closed', async () => {
    const getPromotions = vi.fn(async () => [FREE_SHIP]);
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions, updateItem: async () => L1 }),
      initialCart: L1,
    });
    cartStore.openSidebar();
    await flush();
    cartStore.closeSidebar();

    void cartStore.updateItem('L1', 3);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([]);
    await flushDebouncedCartWork();
    expect(getPromotions).toHaveBeenCalledTimes(1);

    cartStore.openSidebar();
    await flush();
    expect(getPromotions).toHaveBeenCalledTimes(2);
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([FREE_SHIP]);
  });
});

describe('cartStore — a page that has signed out', () => {
  const FREE_SHIP = { id: 'promo_free_ship', title: 'Free shipping', applied: false };
  const L1 = snapshot('cart', [
    { id: 'L1', productId: 'p1', title: 'Wine', quantity: 1, unitPrice: 1000 },
  ]);

  let reload: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetPageSignOutForTests();
    reload = vi.fn();
    vi.spyOn(window.location, 'reload').mockImplementation(reload);
    cartStore.closeSidebar();
    cartStore.configure({ adapter: stubAdapter(), initialCart: null });
  });

  afterEach(() => {
    resetPageSignOutForTests();
    vi.restoreAllMocks();
  });

  it('empties the cart at the sign-out: lines, promotions, quote, failed lines and the saved count', async () => {
    const quote = { subtotal: 1000, savings: 200, total: 800 };
    const getQuote = vi.fn(async () => ({ promotions: [FREE_SHIP], totals: quote }));
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getQuote }),
      initialCart: L1,
    });
    cartStore.openSidebar();
    await flush();
    expect(cartStore.getSnapshot().cart?.quote).toEqual(quote);
    expect(window.localStorage.getItem('pg_cart_item_count_v1')).toBe('1');

    markPageSignedOut();

    const { cart, ...rest } = cartStore.getSnapshot();
    expect(cart).toMatchObject({ lines: [], itemCount: 0, subtotal: 0, promotions: [] });
    expect(cart?.quote).toBeUndefined();
    expect(rest).toMatchObject({ error: null, lineSync: {}, persistedItemCount: 0 });
    expect(window.localStorage.getItem('pg_cart_item_count_v1')).toBe('0');
  });

  it('an add still waiting for its answer at the sign-out rejects with signed_out', async () => {
    const answer = deferred<CartSnapshot>();
    cartStore.configure({
      adapter: stubAdapter({ addItem: () => answer.promise }),
      initialCart: EMPTY,
    });
    const add = cartStore
      .addItem({ kind: 'gift-card', productId: 'gift', purchaseOptionId: 'var_gift' } as never)
      .catch((error: unknown) => error);
    await flushDebouncedCartWork();

    markPageSignedOut();

    expect(await add).toMatchObject({ code: 'signed_out' });
    answer.resolve(L1);
    await flush();
    expect(cartStore.getSnapshot().cart?.lines).toEqual([]);
  });

  it('a reconfiguration after the sign-out changes nothing: the cart stays empty, initialCart included', async () => {
    const other = snapshot('other', [
      { id: 'L9', productId: 'p9', title: 'Other', quantity: 4, unitPrice: 900 },
    ]);
    cartStore.configure({
      adapter: stubAdapter({ getPromotions: async () => [FREE_SHIP] }),
      initialCart: L1,
    });
    cartStore.openSidebar();
    await flush();
    expect(cartStore.getSnapshot().cart?.promotions).toEqual([FREE_SHIP]);
    markPageSignedOut();
    const before = cartStore.getSnapshot();

    const later = stubAdapter({ getPromotions: vi.fn(async () => []) });
    for (const options of [
      { adapter: later },
      { initialCart: other },
      { initialCart: null },
      { adapter: later, initialCart: other },
    ]) {
      cartStore.configure(options);
      expect(cartStore.getSnapshot(), JSON.stringify(Object.keys(options))).toBe(before);
    }
    await flush();
    expect(cartStore.getSnapshot()).toBe(before);
    expect(later.getPromotions).not.toHaveBeenCalled();
  });

  it('a cart that is loading at the sign-out is empty, and stays so through a reconfiguration and its answer', async () => {
    const load = deferred<CartSnapshot>();
    cartStore.configure({
      adapter: stubAdapter({ getCart: () => load.promise }),
      initialCart: null,
    });
    void cartStore.refresh();
    expect(cartStore.getSnapshot().isLoading).toBe(true);
    markPageSignedOut();
    const before = cartStore.getSnapshot();

    cartStore.configure({ adapter: stubAdapter(), initialCart: L1 });

    expect(cartStore.getSnapshot()).toBe(before);
    expect(before).toMatchObject({ isLoading: false, cart: { lines: [], itemCount: 0 } });
    load.resolve(L1);
    await flush();
    expect(cartStore.getSnapshot()).toBe(before);
  });

  it('a checkout under way at the sign-out is no longer shown as under way, and rejects', async () => {
    const write = deferred<CartSnapshot>();
    cartStore.configure({
      adapter: stubAdapter({ updateItem: () => write.promise }),
      initialCart: L1,
    });
    void cartStore.updateItem('L1', 2);
    const checkout = cartStore.checkout().catch((error: unknown) => error);
    await flush();
    expect(cartStore.getSnapshot().isMutating).toBe(true);
    markPageSignedOut();
    const before = cartStore.getSnapshot();

    cartStore.configure({ adapter: stubAdapter() });

    expect(cartStore.getSnapshot()).toBe(before);
    expect(before.isMutating).toBe(false);
    write.resolve(L1);
    expect(await checkout).toMatchObject({ code: 'signed_out' });
  });

  it('each cart action the visitor starts after the sign-out reloads the page once, however often, and still rejects', async () => {
    const actions = {
      addItem: () => cartStore.addItem(cab),
      updateItem: () => cartStore.updateItem('L1', 3),
      removeItem: () => cartStore.removeItem('L1'),
      checkout: () => cartStore.checkout(),
    };
    for (const [name, act] of Object.entries(actions)) {
      // Each action on its own fresh page.
      resetPageSignOutForTests();
      reload.mockClear();
      cartStore.configure({ adapter: stubAdapter(), initialCart: L1 });
      markPageSignedOut();

      for (let click = 0; click < 3; click += 1) {
        await expect(act(), name).rejects.toMatchObject({ code: 'signed_out' });
      }
      expect(reload, name).toHaveBeenCalledTimes(1);
    }
  });

  it('a refresh, an opened sheet or a pg:cart-refresh after the sign-out does not reload', async () => {
    cartStore.configure({
      adapter: stubAdapter({ getCart: async () => L1, getPromotions: async () => [] }),
      initialCart: null,
    });
    markPageSignedOut();

    await cartStore.refresh();
    cartStore.openSidebar();
    window.dispatchEvent(new Event('pg:cart-refresh'));
    await flushDebouncedCartWork();

    expect(reload).not.toHaveBeenCalled();
  });

  it('a refresh after the sign-out reads nothing', async () => {
    const getCart = vi.fn(async () => L1);
    cartStore.configure({ adapter: stubAdapter({ getCart }), initialCart: null });
    markPageSignedOut();
    const before = cartStore.getSnapshot();

    await cartStore.refresh();

    expect(getCart).not.toHaveBeenCalled();
    expect(cartStore.getSnapshot()).toBe(before);
  });

  it('the first cart read, in flight at the sign-out, is not shown, nor is its failure', async () => {
    for (const land of [
      (load: ReturnType<typeof deferred<CartSnapshot>>) => load.resolve(L1),
      (load: ReturnType<typeof deferred<CartSnapshot>>) => load.reject(new Error('boom')),
    ]) {
      resetPageSignOutForTests();
      const load = deferred<CartSnapshot>();
      cartStore.configure({
        adapter: stubAdapter({ getCart: () => load.promise }),
        initialCart: null,
      });
      const refresh = cartStore.refresh();
      markPageSignedOut();
      const after = cartStore.getSnapshot();

      land(load);
      await refresh;
      await flush();

      expect(cartStore.getSnapshot()).toBe(after);
      expect(cartStore.getSnapshot().cart?.lines).toEqual([]);
      expect(cartStore.getSnapshot().error).toBeNull();
    }
  });

  it('a write or a checkout after the sign-out rejects with signed_out, sends nothing and changes nothing', async () => {
    const adapter = stubAdapter();
    cartStore.configure({ adapter, initialCart: L1 });
    markPageSignedOut();
    const before = cartStore.getSnapshot();

    for (const write of [
      () => cartStore.addItem(cab),
      () => cartStore.updateItem('L1', 3),
      () => cartStore.removeItem('L1'),
      () => cartStore.checkout(),
    ]) {
      await expect(write()).rejects.toMatchObject({ code: 'signed_out' });
      expect(cartStore.getSnapshot()).toBe(before);
    }
    await flushDebouncedCartWork();

    expect(cartStore.getSnapshot()).toBe(before);
    expect(adapter.addItem).not.toHaveBeenCalled();
    expect(adapter.updateItem).not.toHaveBeenCalled();
    expect(adapter.removeItem).not.toHaveBeenCalled();
    expect(adapter.createCheckout).not.toHaveBeenCalled();
  });

  it('a write still waiting out its debounce at the sign-out is never sent', async () => {
    const adapter = stubAdapter();
    cartStore.configure({ adapter, initialCart: L1 });
    void cartStore.updateItem('L1', 2);
    markPageSignedOut();
    const before = cartStore.getSnapshot();

    await flushDebouncedCartWork();

    expect(adapter.updateItem).not.toHaveBeenCalled();
    expect(cartStore.getSnapshot()).toBe(before);
  });

  it('a write in flight at the sign-out is not applied, whether it succeeds or fails', async () => {
    const bundleCart = snapshot('cart', [
      { ...serverCabCart.lines[0], components: [{ title: '2024 Roussanne', quantity: 3 }] },
    ]);
    const writes = {
      add: { start: EMPTY, write: () => cartStore.addItem(cab), answer: bundleCart },
      update: { start: L1, write: () => cartStore.updateItem('L1', 2), answer: L1 },
      remove: { start: L1, write: () => cartStore.removeItem('L1'), answer: EMPTY },
    };
    for (const [kind, { start, write, answer }] of Object.entries(writes)) {
      for (const outcome of ['succeeds', 'fails'] as const) {
        resetPageSignOutForTests();
        const gate = deferred<CartSnapshot>();
        cartStore.configure({
          adapter: stubAdapter({
            addItem: () => gate.promise,
            updateItem: () => gate.promise,
            removeItem: () => gate.promise,
          }),
          initialCart: start,
        });
        void write();
        await flushDebouncedCartWork();
        markPageSignedOut();
        const before = cartStore.getSnapshot();

        if (outcome === 'succeeds') gate.resolve(answer);
        else gate.reject(new CartRequestError({ code: 'item_unavailable', message: 'nope' }));
        await flush();
        await flush();

        expect(cartStore.getSnapshot(), `${kind} ${outcome}`).toBe(before);
      }
    }
  });

  it('an opened sheet asks for no quote, and a quote in flight at the sign-out is not shown', async () => {
    const quote = deferred<CartPromotionView[]>();
    const getPromotions = vi.fn(() => quote.promise);
    cartStore.configure({ adapter: stubAdapter({ getPromotions }), initialCart: L1 });
    cartStore.openSidebar();
    expect(getPromotions).toHaveBeenCalledTimes(1);
    markPageSignedOut();
    const before = cartStore.getSnapshot();

    quote.resolve([FREE_SHIP]);
    await flush();
    expect(cartStore.getSnapshot()).toBe(before);

    // A fresh sheet on the signed-out page.
    const later = vi.fn(async () => [FREE_SHIP]);
    cartStore.configure({ adapter: stubAdapter({ getPromotions: later }), initialCart: L1 });
    cartStore.openSidebar();
    await flush();
    expect(later).not.toHaveBeenCalled();
  });

  it('a checkout under way at the sign-out asks for no session, and one answered after it is not gone to', async () => {
    const href = window.location.href;

    // Waiting for a write when the page signs out: no checkout is asked for.
    const write = deferred<CartSnapshot>();
    const waiting = stubAdapter({ updateItem: () => write.promise });
    cartStore.configure({ adapter: waiting, initialCart: L1 });
    void cartStore.updateItem('L1', 2);
    const first = cartStore.checkout().catch((error: unknown) => error);
    await flush();
    markPageSignedOut();
    write.resolve(L1);
    expect(await first).toMatchObject({ code: 'signed_out' });
    expect(waiting.createCheckout).not.toHaveBeenCalled();

    // The checkout session answers after the sign-out.
    resetPageSignOutForTests();
    const answer = deferred<{ url: string }>();
    cartStore.configure({
      adapter: stubAdapter({ createCheckout: () => answer.promise }),
      initialCart: L1,
    });
    const second = cartStore.checkout().catch((error: unknown) => error);
    await flush();
    markPageSignedOut();
    const during = cartStore.getSnapshot();
    answer.resolve({ url: 'https://checkout.example/session' });

    expect(await second).toMatchObject({ code: 'signed_out' });
    expect(cartStore.getSnapshot()).toBe(during);
    expect(window.location.href).toBe(href);
  });
});

describe('cartStore — checkout attribution', () => {
  const L1 = snapshot('cart', [
    { id: 'L1', productId: 'p1', title: 'Wine', quantity: 1, unitPrice: 1000 },
  ]);
  const STORED_TOUCH = {
    params: { source: 'newsletter', medium: 'email', campaign: 'spring' },
    referrerDomain: 'mail.google.com',
    clickId: 'google',
    landingPath: '/wines/rose',
    capturedAt: new Date().toISOString(),
  };

  afterEach(() => {
    window.localStorage.removeItem(DEFAULT_UTM_STORAGE_KEY);
    vi.restoreAllMocks();
  });

  it("sends the stored touch as the session's attribution, and keeps the UTMs on the URL", async () => {
    window.localStorage.setItem(DEFAULT_UTM_STORAGE_KEY, JSON.stringify(STORED_TOUCH));
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            checkoutUrl: 'https://store.example.com/checkout/abc',
            sessionId: 'session-1',
          }),
          { status: 200 },
        ),
    );
    let cartToken: string | null = 'cart-token-1';
    const adapter = createStorefrontApiCartAdapter({
      baseUrl: 'https://api.example.com/public/v1',
      publishableKey: 'pk_test',
      tokenStorage: {
        getCartToken: () => cartToken,
        setCartToken: (value) => {
          cartToken = value;
        },
        clearCartToken: () => {
          cartToken = null;
        },
      },
      fetcher: fetcher as unknown as typeof fetch,
    });
    const navigate = vi.fn();
    vi.spyOn(window.location, 'href', 'set').mockImplementation(navigate);
    cartStore.configure({ adapter, initialCart: L1 });

    await cartStore.checkout();

    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/public/v1/checkout/session');
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      attribution: {
        utmSource: 'newsletter',
        utmMedium: 'email',
        utmCampaign: 'spring',
        referrerDomain: 'mail.google.com',
        landingPage: '/wines/rose',
      },
    });
    expect(body).not.toHaveProperty('utm');
    expect(navigate).toHaveBeenCalledWith(
      'https://store.example.com/checkout/abc?utm_source=newsletter&utm_medium=email&utm_campaign=spring',
    );
  });

  it('hands a custom adapter the touch, and its UTMs as before', async () => {
    window.localStorage.setItem(DEFAULT_UTM_STORAGE_KEY, JSON.stringify(STORED_TOUCH));
    const createCheckout = vi.fn(async () => ({ url: 'https://checkout.example/' }));
    vi.spyOn(window.location, 'href', 'set').mockImplementation(() => {});
    cartStore.configure({ adapter: stubAdapter({ createCheckout }), initialCart: L1 });

    await cartStore.checkout();

    expect(createCheckout).toHaveBeenCalledWith({
      utm: STORED_TOUCH.params,
      acquisition: {
        utm: STORED_TOUCH.params,
        referrerDomain: 'mail.google.com',
        clickId: 'google',
        landingPath: '/wines/rose',
      },
    });
  });
});
