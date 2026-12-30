// A customer with a price of her own ($40, where retail is $48) on a page of a
// winery's site: the purchase panel, the drawer, the cart store and the real
// clients over a pretend store. Only the public product read is mocked. The
// numbers in the titles are the approved cases of WINE-8684.
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { track } from '../analytics/tracker.js';
import { cartStore } from '../cart/cart-store.js';
import { resetCartTokenSignOutForTests } from '../cart/cart-token-sign-out.js';
import { customerSessionStore } from '../storefront-api/customer-session-store.js';
import CartRuntime from './CartRuntime.js';
import { CartSidebar } from './CartSidebar.js';
import { exampleCartSidebarThemes } from './cart-sidebar-example-themes.js';
import { useCartSidebar } from './use-cart-sidebar.js';
import { usePurchasePanel } from './use-purchase-panel.js';

const VARIATION = { id: 'var-1', sku: 'cab', price: 4800, isDefault: true, unitName: 'Bottle' };
vi.mock('../analytics/tracker.js', () => ({ track: vi.fn() }));
vi.mock('../storefront-api/products.js', () => ({
  fetchStorefrontProductBySlug: async () => ({
    id: 'prod',
    slug: 'cabernet',
    name: 'Estate Cabernet',
    defaultVariation: VARIATION,
    variations: [VARIATION],
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal(
  'IntersectionObserver',
  class {
    observe() {}
    disconnect() {}
    unobserve() {}
  },
);

const STORE = {
  baseUrl: 'https://store.example.com/api/public/v1',
  publishableKey: 'pk_test',
  showCustomerPrices: true,
};
const UNREAD = "The price didn't load.";

/** The store. Whoever is signed in when it answers gets their own price. */
class Store {
  signedIn = true;
  customerId = 'cus_1';
  /** The winery's switch, as the session answer has it. */
  customPrices: { customPricesEnabled?: boolean } = { customPricesEnabled: true };
  own: number | null = 4000;
  off = 0;
  items: { id: string; quantity: number }[] = [];
  /** Requests that fail, and requests that wait, by key. */
  failing = new Set<string>();
  /** Requests the store refuses, with its answer. */
  refusing = new Map<string, () => Response>();
  waiting = new Map<string, Promise<void>>();
  /** What the answer to an add is, when it can't be read. */
  addAnswer: (() => Response) | null = null;
  calls: string[] = [];

  price = () => (this.signedIn && this.own !== null ? this.own : 4800);
  count = (key: string) => this.calls.filter((call) => call === key).length;

  /** Holds the answers to `key` until the returned function is called. */
  hold(key: string) {
    let open = () => {};
    this.waiting.set(key, new Promise((resolve) => (open = resolve)));
    return async () => {
      this.waiting.delete(key);
      open();
      await settle();
    };
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${String(input).replace(STORE.baseUrl, '')}`;
    const body = init.body ? JSON.parse(init.body as string) : {};
    this.calls.push(key);
    // Written before the wait, answered after it.
    const answer = this.failing.has(key)
      ? Response.json({ message: 'PLATFORM' }, { status: 500 })
      : (this.refusing.get(key)?.() ?? this.answer(key, body));
    await this.waiting.get(key);
    return answer;
  };

  private answer(key: string, body: { quantity?: number }) {
    const price = this.price();
    const count = this.items.reduce((total, item) => total + item.quantity, 0);
    switch (key) {
      case 'GET /auth/session':
        return Response.json(
          this.signedIn
            ? {
                status: 'authenticated',
                customer: { id: this.customerId, firstName: 'Anna' },
                ...this.customPrices,
              }
            : { status: 'anonymous' },
        );
      case 'POST /auth/logout':
        this.signedIn = false;
        this.items = [];
        return new Response(null, { status: 200 });
      case 'POST /purchase-context':
        return Response.json({
          pricing: [
            {
              variationId: 'var-1',
              retailPrice: 4800,
              ...(this.signedIn && this.own !== null
                ? { basePrice: price, basePriceKind: 'custom' }
                : {}),
              customerPrice: price - this.off,
              savings: this.off ? { amount: this.off, basisPoints: 2000 } : null,
              appliedPromotions: [],
            },
          ],
          memberships: [],
          availability: [
            {
              productVariationId: 'var-1',
              status: 'available',
              canAddToCart: true,
              canAddToWishlist: false,
              quantityLimit: null,
            },
          ],
        });
      case 'POST /carts':
        return Response.json({ cartToken: 'token', draftId: 'draft' });
      case 'POST /carts/current/items':
        if (this.items.length === 0) this.items.push({ id: 'item-1', quantity: 0 });
        this.items[0].quantity += body.quantity ?? 1;
        // After promotions: never a base price.
        if (this.addAnswer) return this.addAnswer();
        return Response.json({ itemId: 'item-1', unitPriceCents: price - this.off });
      case 'PATCH /carts/current/items/item-1':
        this.items[0].quantity = body.quantity ?? 0;
        return Response.json({});
      case 'GET /carts/current':
        return Response.json({
          id: 'draft',
          items: this.items.map((item) => ({
            ...item,
            productVariationId: 'var-1',
            productSlug: 'cabernet',
            name: 'Estate Cabernet',
            listPrice: price,
            price: price - this.off,
            ...(price === 4800 ? {} : { retailPrice: 4800, basePriceKind: 'custom' }),
          })),
        });
      case 'POST /checkout/quote': {
        const promotion = { id: 'promo', name: 'Harvest sale' };
        const applied = this.off ? [{ promotion, discountAmount: this.off * count }] : [];
        return Response.json({
          drafts: [
            {
              calculation: {
                subtotal: price * count,
                totalDiscount: this.off * count,
                appliedPromotions: applied,
                promotionDisplay: {
                  progress: [],
                  appliedPromotions: applied.map((each) => ({
                    ...each.promotion,
                    hasFreeShipping: false,
                  })),
                },
              },
            },
          ],
        });
      }
      default:
        return Response.json({}, { status: 404 });
    }
  }
}

let store: Store;
let root: Root | null = null;
let container: HTMLElement;
let panel: ReturnType<typeof usePurchasePanel>;
/** What a drawer of the site's own reads. */
let own: ReturnType<typeof useCartSidebar>;

function Panel() {
  panel = usePurchasePanel({
    storefrontApi: STORE,
    slug: 'cabernet',
    cartSeed: { slug: 'cabernet', title: 'Estate Cabernet' },
  });
  own = useCartSidebar();
  return null;
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(1500));

/** A page load, as a browser does it: nothing but the cart token survives. */
async function loadPage() {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  resetCartTokenSignOutForTests();
  customerSessionStore.reset();
  cartStore.configure({ initialCart: null });
  cartStore.closeSidebar();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const parts = [
    createElement(CartRuntime, { key: 'runtime', storefrontApi: STORE }),
    createElement(Panel, { key: 'panel' }),
    createElement(CartSidebar, { key: 'drawer', theme: exampleCartSidebarThemes.noir }),
  ];
  await act(async () => root?.render(createElement(Fragment, null, ...parts)));
  await settle();
}

/** The press on Add to cart, before the store has answered it. */
const pressAdd = () => act(async () => panel.submitAddToCart());
const add = async () => {
  await pressAdd();
  await settle();
};
const open = async () => {
  act(() => cartStore.openSidebar());
  await settle();
};
const close = () => act(() => cartStore.closeSidebar());
const press = async (label: string) => {
  const buttons = [...container.querySelectorAll('button')];
  const button = buttons.find((each) =>
    (each.getAttribute('aria-label') ?? each.textContent ?? '').startsWith(label),
  );
  if (!button) throw new Error(`no button "${label}"`);
  act(() => button.click());
  await settle();
};

const text = (selector: string) =>
  [...container.querySelectorAll(selector)].map((each) => each.textContent);
const drawer = () => container.querySelector('.pgc-root')?.textContent ?? '';
const checkoutButton = () => container.querySelector<HTMLButtonElement>('.pgc-primary');

beforeEach(() => {
  vi.useFakeTimers();
  store = new Store();
  vi.stubGlobal('fetch', store.fetch);
  window.localStorage.clear();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The subtotal's amount, or null while the drawer leaves it out. */
const subtotal = () => text('.pgc-total-sub')[0]?.trim() || null;
const CART = 'GET /carts/current';
const ADD = 'POST /carts/current/items';
const QUOTE = 'POST /checkout/quote';
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

describe('a price of her own in the drawer', () => {
  it('31: the drawer says $40 at once, as the page does', async () => {
    await loadPage();
    await pressAdd();
    expect(text('.pgc-price')).toEqual(['$40']);
    expect(subtotal()).toBe('$40');
    await settle();
    expect(text('.pgc-price')).toEqual(['$40']);
    expect(drawer()).not.toContain('$48');
  });

  it('32: $40 on the line, in the subtotal and after a reload', async () => {
    await loadPage();
    for (const reload of [false, true]) {
      if (reload) {
        await loadPage();
        await open();
      } else await add();
      expect(text('.pgc-price')).toEqual(['$40']);
      expect(text('.pgc-total-sub')).toEqual(['$40']);
      expect(drawer()).not.toContain('$48');
    }
  });

  it('32: with $8 off she pays $32: the promotion is taken off once, and nothing is crossed out', async () => {
    store.off = 800;
    await loadPage();
    await pressAdd();
    expect(text('.pgc-price')).toEqual(['$40']);
    for (const reload of [false, true]) {
      if (reload) {
        await loadPage();
        await open();
      } else await settle();
      expect(text('.pgc-price')).toEqual(['$40']);
      expect(text('.pgc-total-value')).toEqual(['$40']);
      expect(text('.pgc-total-sub')).toEqual(['$40', '$32']);
      expect(text('.pgc-total-save')).toEqual(['You save$8']);
      expect(text('.pgc-price-list, .pgc-total-was')).toEqual([]);
    }
  });

  it('what a promotion takes off is hidden with the other amounts while the tab is', async () => {
    store.off = 800;
    await loadPage();
    await add();
    expect(text('.pgc-total-promo')).toEqual(['Harvest sale−$8']);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(text('.pgc-total-promo')).toEqual(['Harvest sale']);
    expect(drawer()).not.toMatch(/\$\d/);
    visibility.mockReturnValue('visible');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await settle();
    expect(text('.pgc-total-promo')).toEqual(['Harvest sale−$8']);
  });

  it('35: a new price waits until the drawer is opened again, and comes with its subtotal', async () => {
    await loadPage();
    await add();
    store.own = 4400;
    await settle();
    expect([text('.pgc-price'), subtotal()]).toEqual([['$40'], '$40']);

    close();
    // Whichever of the two answers last, the drawer never mixes the moments.
    for (const [late, before, after] of [
      [QUOTE, '$40', '$44'],
      [CART, '$44', '$45'],
    ]) {
      store.own = Number(after.slice(1)) * 100;
      const answer = store.hold(late);
      await open();
      expect([text('.pgc-price'), subtotal()]).toEqual([[before], before]);
      await answer();
      expect([text('.pgc-price'), subtotal()]).toEqual([[after], after]);
      close();
    }
  });

  it('35: a price taken away is retail once the drawer is opened again', async () => {
    await loadPage();
    await add();
    close();
    store.own = null;
    await open();
    expect([text('.pgc-price'), subtotal()]).toEqual([['$48'], '$48']);
  });

  it('a change of quantity brings the store’s price of that moment to every line', async () => {
    await loadPage();
    await add();
    store.own = 4400;
    await press('Increase');
    expect([text('.pgc-price'), subtotal()]).toEqual([['$44'], '$88']);
  });

  it('28: a visitor’s drawer is as today', async () => {
    store.signedIn = false;
    await loadPage();
    await pressAdd();
    for (const settled of [false, true]) {
      if (settled) await settle();
      expect(text('.pgc-price')).toEqual(['$48']);
      expect(text('.pgc-total-value')).toEqual(['$48']);
      expect(text('.pgc-total-sub')).toEqual(['$48']);
      expect(container.querySelector('.pgc-retry, .pgc-unknown')).toBeNull();
    }
  });

  it('53: after signing out no $40 is left, and the next visitor pays retail', async () => {
    vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    await loadPage();
    await add();
    // An answer under way at the sign-out is not shown either.
    const answer = store.hold(CART);
    close();
    act(() => cartStore.openSidebar());
    await act(async () => {
      await customerSessionStore.signOut();
    });
    await answer();
    expect(document.body.innerHTML).not.toContain('$40');
    expect(JSON.stringify(cartStore.getSnapshot())).not.toContain('4000');
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('4000');

    await loadPage();
    await add();
    expect(text('.pgc-price')).toEqual(['$48']);
  });
});

describe('a page that is left or hidden, and comes back', () => {
  const PATCH = 'PATCH /carts/current/items/item-1';
  let visibility: DocumentVisibilityState = 'visible';
  const turn = (next: DocumentVisibilityState) => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const hide = () => act(() => turn('hidden'));
  const show = () => act(() => turn('visible'));
  const ways = [
    [
      'the Back button',
      () =>
        act(() => {
          window.dispatchEvent(new Event('pagehide'));
          turn('hidden');
        }),
      () =>
        act(() => {
          turn('visible');
          window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
        }),
    ],
    ['another tab', hide, show],
  ] as const;
  const signIn = (customerId: string, price: number, off: number) =>
    Object.assign(store, { customerId, own: price, off });
  const amounts = () => [text('.pgc-price'), text('.pgc-total-sub')];
  const reads = () => [store.count(CART), store.count(QUOTE)];
  /** Neither the drawer nor what a drawer of the site's own reads has an amount. */
  const expectNoAmount = () => {
    expect(drawer()).not.toMatch(/\$\d/);
    const { cart, lines, subtotal: sum } = own;
    expect([sum, cart?.subtotal, cart?.quote]).toEqual([0, 0, undefined]);
    expect(lines.map((line) => [line.unitPrice, line.priceStatus])).toEqual([[0, 'loading']]);
    expect(JSON.stringify([cart, cartStore.getSnapshot()])).not.toMatch(/savings|3800|4000/);
  };

  beforeEach(() => {
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
  });
  afterEach(() => expect(window.location.reload).not.toHaveBeenCalled());

  for (const [what, go, back] of ways) {
    it(`${what}: amounts read for another customer are not hers`, async () => {
      await loadPage();
      await add();
      close();
      signIn('cus_2', 3800, 700);
      await open();
      expect(amounts()).toEqual([['$38'], ['$38', '$31']]);

      go();
      expectNoAmount();
      signIn('cus_1', 4000, 0);
      store.calls = [];
      const answer = store.hold(CART);
      back();
      await settle();
      expectNoAmount();
      expect(text('.pgc-step-qty')).toEqual(['1']);
      await answer();
      expect(amounts()).toEqual([['$40'], ['$40']]);
      expect(text('.pgc-total-promo')).toEqual([]);
      expect(reads()).toEqual([1, 1]);
    });

    for (const late of [PATCH, CART])
      it(`${what}: a change made for another customer, ${late} answered while away, lands once`, async () => {
        await loadPage();
        await add();
        signIn('cus_2', 3800, 700);
        store.calls = [];
        const answer = store.hold(late);
        await press('Increase');
        go();
        await answer();
        expectNoAmount();
        signIn('cus_1', 4000, 0);
        const before = store.count(CART);
        back();
        await settle();
        expect(text('.pgc-step-qty')).toEqual(['2']);
        expect(amounts()).toEqual([['$40'], ['$80']]);
        expect([store.count(PATCH), store.count(CART) - before]).toEqual([1, 1]);
        expect(store.items).toEqual([{ id: 'item-1', quantity: 2 }]);
      });

    it(`${what}, a change still under way on return: its own read brings the amounts`, async () => {
      await loadPage();
      await add();
      store.calls = [];
      const answer = store.hold(PATCH);
      await press('Increase');
      go();
      back();
      await settle();
      expect(reads()).toEqual([0, 0]);
      expectNoAmount();
      await answer();
      expect(amounts()).toEqual([['$40'], ['$80']]);
      expect([store.count(PATCH), ...reads()]).toEqual([1, 1, 1]);
    });

    it(`${what}, the drawer closed: the same customer gets one cart read and no quote`, async () => {
      await loadPage();
      await add();
      close();
      store.calls = [];
      go();
      back();
      await settle();
      expect(reads()).toEqual([1, 0]);
      expect(own.subtotal).toBe(4000);
    });

    it(`${what}, and the new read fails: the price didn’t load, and Try again reads`, async () => {
      quiet();
      await loadPage();
      await add();
      store.failing.add(CART);
      go();
      back();
      await settle();
      expect(text('.pgc-price-failed')).toEqual([`${UNREAD} Try again`]);
      expect(drawer()).not.toMatch(/\$\d/);
      store.failing.clear();
      await press('Try again');
      expect(amounts()).toEqual([['$40'], ['$40']]);
    });

    it(`${what}, before the first cart read answered: only a new read brings amounts`, async () => {
      await loadPage();
      await add();
      signIn('cus_2', 3800, 0);
      const answer = store.hold(CART);
      await loadPage();
      await open();
      go();
      await answer();
      expectNoAmount();
      signIn('cus_2', 4000, 0);
      back();
      await settle();
      expect(amounts()).toEqual([['$40'], ['$40']]);
    });

    for (const [who, change] of [
      ['a visitor', { signedIn: false }],
      ['the switch off', { customPrices: { customPricesEnabled: false } }],
      ['the switch missing', { customPrices: {} }],
    ] as const)
      it(`${what}, ${who}: the drawer keeps its amounts and reads nothing`, async () => {
        Object.assign(store, change);
        await loadPage();
        await add();
        const before = amounts();
        store.calls = [];
        go();
        expect(amounts()).toEqual(before);
        back();
        await settle();
        expect(amounts()).toEqual(before);
        expect(reads()).toEqual([0, 0]);
      });
  }

  it('a refused add from before: sent again, it names no old price', async () => {
    quiet();
    signIn('cus_1', 3800, 0);
    await loadPage();
    store.failing.add(ADD);
    await add();
    hide();
    signIn('cus_1', 4000, 0);
    show();
    await settle();
    store.failing = new Set([CART]);
    await press('Increase');
    expect(store.items).toEqual([{ id: 'item-1', quantity: 2 }]);
    expect(drawer()).not.toMatch(/\$38|\$76/);
    store.failing.clear();
    await press('Try again');
    expect(amounts()).toEqual([['$40'], ['$80']]);
  });

  it('checkout meanwhile is reported without a subtotal', async () => {
    await loadPage();
    await add();
    hide();
    store.hold('GET /auth/session');
    show();
    vi.mocked(track).mockClear();
    await act(async () => void own.checkout().catch(() => {}));
    expect(track).toHaveBeenCalledExactlyOnceWith({ type: 'checkout_started', cartItemCount: 1 });
  });
});

describe('a price that isn’t known', () => {
  it('while the first read of the cart runs the drawer names no amount', async () => {
    await loadPage();
    await add();
    const answer = store.hold(CART);
    await loadPage();
    await open();
    expect(drawer()).not.toMatch(/\$/);
    expect(subtotal()).toBeNull();
    await answer();
    expect([text('.pgc-price'), subtotal()]).toEqual([['$40'], '$40']);
  });

  for (const [what, key] of [
    ['her price', 'POST /purchase-context'],
    ['the sign-in', 'GET /auth/session'],
  ])
    it(`36: ${what} didn’t load on the page: Add works, and the line waits for the cart`, async () => {
      quiet();
      store.failing.add(key);
      await loadPage();
      const answer = store.hold(CART);
      await add();
      expect(text('.pgc-price')).toEqual(['Loading price']);
      expect(text('.pgc-total-side')).toEqual([]);
      expect(subtotal()).toBeNull();
      expect(drawer()).not.toMatch(/\$/);
      expect(checkoutButton()?.disabled).toBe(false);

      await answer();
      expect([text('.pgc-price'), subtotal()]).toEqual([['$40'], '$40']);
    });

  it('36: when the cart can’t be read either, the line says so and Try again brings the price', async () => {
    quiet();
    for (const key of ['POST /purchase-context', CART, QUOTE]) store.failing.add(key);
    await loadPage();
    await add();
    expect(text('.pgc-price-failed')).toEqual([`${UNREAD} Try again`]);
    expect(text('.pgc-price')).toEqual([]);
    expect(subtotal()).toBeNull();
    expect(drawer()).not.toMatch(/\$|wasn't saved/);
    expect(checkoutButton()?.disabled).toBe(false);

    await press('Try again');
    expect(text('.pgc-price-failed')).toEqual([`${UNREAD} Try again`]);

    store.failing.clear();
    const answer = store.hold(CART);
    await press('Try again');
    expect(text('.pgc-price')).toEqual(['Loading price']);
    await answer();
    expect([text('.pgc-price'), subtotal()]).toEqual([['$40'], '$40']);
    expect(store.count(ADD)).toBe(1);
  });

  it('a cart read that never answers didn’t load, after ten seconds', async () => {
    quiet();
    store.failing.add('POST /purchase-context');
    await loadPage();
    store.hold(CART);
    await add();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(text('.pgc-price-failed')).toEqual([`${UNREAD} Try again`]);
  });
});

describe('an add that was refused', () => {
  it('stays in the drawer, and counts only once it is in the cart', async () => {
    quiet();
    store.failing.add(ADD);
    await loadPage();
    await add();
    const counted = () => cartStore.getSnapshot().persistedItemCount;
    expect([text('.pgc-line-status-failed').length, text('.pgc-step-qty')]).toEqual([1, ['1']]);
    expect([subtotal(), counted()]).toEqual(['$0', 0]);

    store.failing.clear();
    await press('Increase');
    expect([text('.pgc-price'), subtotal(), counted()]).toEqual([['$40'], '$80', 2]);

    // A refused change is a line of the cart: it counts, also before the next read.
    for (const key of ['PATCH /carts/current/items/item-1', CART]) store.failing.add(key);
    await press('Increase');
    const { cart, lineSync } = cartStore.getSnapshot();
    expect(Object.values(lineSync)).toMatchObject([{ status: 'failed' }]);
    expect(cart?.itemCount).toBe(3);
  });
});

describe('an add that was written stays an add', () => {
  it('keeps the line, its price and its id when the read after it fails', async () => {
    quiet();
    store.failing.add(CART);
    await loadPage();
    await add();
    expect(text('.pgc-price')).toEqual(['$40']);
    expect(drawer()).not.toContain("wasn't saved");
    expect(checkoutButton()?.disabled).toBe(false);

    // The next change goes to the line that was written.
    await press('Increase');
    expect(store.count(ADD)).toBe(1);
    expect(store.count('PATCH /carts/current/items/item-1')).toBe(1);
    expect(store.items).toEqual([{ id: 'item-1', quantity: 2 }]);
    expect(drawer()).not.toContain("wasn't saved");
  });
});

describe('a change', () => {
  const PATCH = 'PATCH /carts/current/items/item-1';

  it('costs one cart read and one quote, however many presses', async () => {
    await loadPage();
    await add();
    store.calls = [];
    act(() => void cartStore.updateItem(cartStore.getSnapshot().cart?.lines[0]?.id ?? '', 2));
    await press('Increase');
    expect(store.calls.toSorted()).toEqual([CART, PATCH, QUOTE]);
  });

  it('whose cart can’t be read after it: the subtotal is empty until Try again reads', async () => {
    quiet();
    await loadPage();
    await add();
    store.own = 4500;
    store.failing.add(CART);
    store.calls = [];
    await press('Increase');
    expect(store.count(QUOTE)).toBe(1);
    expect(text('.pgc-price')).toEqual(['$40']);
    expect(subtotal()).toBeNull();
    expect(text('.pgc-retry')).toEqual(['Try again']);
    expect(checkoutButton()?.disabled).toBe(false);

    await press('Try again');
    expect(subtotal()).toBeNull();
    store.failing.clear();
    await press('Try again');
    expect([text('.pgc-price'), subtotal()]).toEqual([['$45'], '$90']);
    expect(text('.pgc-retry')).toEqual([]);
  });

  const NOT_SAVED = "This change wasn't saved. Try again.";
  for (const [what, status, body, words] of [
    ['400 without a text', 400, {}, NOT_SAVED],
    ['400 with a reason but no text', 400, { data: { reason: 'out_of_stock' } }, NOT_SAVED],
    ['400 with only spaces', 400, { message: ' \n ' }, NOT_SAVED],
    [
      '400 with spaces before a text',
      400,
      { error: { message: ' ' }, message: 'Two left.' },
      'Two left.',
    ],
    ['409 with only a code', 409, { error: 'cart_locked' }, NOT_SAVED],
    ['422 with a text', 422, { message: 'Only two left.' }, 'Only two left.'],
    ['400 with a text', 400, { error: { message: 'Only two left.' } }, 'Only two left.'],
    ['503 with a text', 503, { message: 'Upstream timed out' }, NOT_SAVED],
  ] as const)
    it(`that failed with a ${what}: the line says so`, async () => {
      quiet();
      await loadPage();
      await add();
      store.refusing.set(PATCH, () => Response.json(body, { status }));
      await press('Increase');
      expect([text('.pgc-line-status-failed'), text('.pgc-error')]).toEqual([[words], [words]]);
    });

  it('that failed: the line shows the store’s quantity, and checkout opens with it', async () => {
    quiet();
    await loadPage();
    await add();
    for (const key of [PATCH, CART]) store.failing.add(key);
    await press('Increase');
    const words = ["This change wasn't saved. Try again."];
    expect([text('.pgc-line-status-failed'), text('.pgc-error')]).toEqual([words, words]);
    expect(subtotal()).toBeNull();
    expect(checkoutButton()?.disabled).toBe(true);

    store.failing.delete(CART);
    await press('Try again');
    expect([text('.pgc-step-qty'), subtotal()]).toEqual([['1'], '$40']);
    expect(text('.pgc-line-status-failed')).toHaveLength(1);
    expect(checkoutButton()?.disabled).toBe(false);
  });
});

describe('an add whose answer can’t be read is stored', () => {
  const brokenOff = () =>
    new Response(new ReadableStream({ start: (stream) => stream.error(new Error('cut')) }));
  for (const [what, answer] of [
    ['is cut short', () => new Response('{"itemId":')],
    ['breaks off', brokenOff],
  ] as const) {
    it(`${what}: the line stays, and the next change goes to it`, async () => {
      store.addAnswer = answer;
      await loadPage();
      await add();
      await press('Increase');
      expect(store.count(ADD)).toBe(1);
      expect(store.items).toEqual([{ id: 'item-1', quantity: 2 }]);
      expect(drawer()).not.toContain("wasn't saved");
    });

    it(`${what}, and the cart can’t be read either: a press meanwhile adds nothing twice`, async () => {
      quiet();
      store.addAnswer = answer;
      store.failing.add(CART);
      await loadPage();
      const written = store.hold(ADD);
      await add();
      await press('Increase');
      await written();
      expect(store.count(ADD)).toBe(1);
      expect(store.items).toEqual([{ id: 'item-1', quantity: 1 }]);
      expect(drawer()).toContain('could not be matched');
    });
  }
});

describe('a cart that can’t be read', () => {
  it('says so once, without an amount, until Try again', async () => {
    quiet();
    await loadPage();
    await add();
    store.failing.add(CART);
    store.calls = [];
    const answer = store.hold(CART);
    await loadPage();
    await answer();
    await settle();
    expect(store.count(CART)).toBe(1);
    await open();
    expect(text('.pgc-empty')).toEqual(["Your cart didn't load.Try again"]);
    expect(drawer()).not.toMatch(/\$|empty/);

    store.failing.clear();
    await press('Try again');
    expect([text('.pgc-price'), subtotal()]).toEqual([['$40'], '$40']);
  });
});
