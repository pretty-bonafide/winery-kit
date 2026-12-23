// The drawer's money, as a shopper reads it before and after a page reload: the
// sidebar, the cart store and the live adapter over a pretend store that answers
// as wine-turbo's public API contract says. A cart line's `listPrice` is before
// promotions and its `price` after them; the cart's `subtotal` is after them; the
// quote names the subtotal before them and what each takes off. A club member's
// price is a promotion like any other.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cartStore } from '../cart/cart-store.js';
import type { CartAddInput } from '../cart/cart-types.js';
import { createStorefrontApiCartAdapter } from '../cart/storefront-api-cart-adapter.js';
import { buildSelectedCartInput } from '../pdp/purchase-panel-state.js';
import { CartSidebar } from './CartSidebar.js';
import { exampleCartSidebarThemes } from './cart-sidebar-example-themes.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'https://api.example.com/public/v1';

interface Case {
  input: CartAddInput;
  /** What the store's catalog charges for one, before promotions. */
  listPrice: number;
  /** What the shopper's promotion takes off one. */
  off: number;
  /** What the store's cart read says of the line besides its money. */
  facts?: object;
}

const memberPricing = {
  variationId: 'var-syrah',
  retailPrice: 5200,
  customerPrice: 4160,
  savings: { amount: 1040, basisPoints: 2000 },
  appliedPromotions: [{ id: 'promo', name: 'Cellar Club', description: '' }],
};
const component = (id: string, name: string) => ({
  productVariationId: id,
  name,
  quantity: 1,
  choice: { chosenUnits: 1 },
});
const event = {
  id: 'event',
  startsAt: '2027-05-16T18:00:00.000Z',
  timezone: 'America/Los_Angeles',
  ticketClassName: 'General',
};

const CASES: Record<string, Case> = {
  wine: {
    input: {
      productId: 'syrah',
      purchaseOptionId: 'var-syrah',
      display: { title: 'Syrah', unitPrice: 5200 },
    },
    listPrice: 5200,
    off: 520,
  },
  "a wine at a member's price": {
    input: buildSelectedCartInput(
      { productId: 'syrah', display: { title: 'Syrah', unitPrice: 5200 } },
      { id: 'var-syrah', price: 5200 },
      memberPricing,
    ),
    listPrice: 5200,
    off: 1040,
  },
  'a bundle': {
    input: {
      productId: 'trio',
      purchaseOptionId: 'var-trio',
      display: {
        title: 'Trio',
        unitPrice: 13000,
        components: [{ title: 'Syrah', quantity: 3 }],
      },
    },
    listPrice: 13000,
    off: 1300,
    facts: { components: [{ name: 'Syrah', quantity: 3 }] },
  },
  'a gift card': {
    input: {
      kind: 'gift-card',
      productId: 'card',
      productSlug: 'card',
      amountCents: 10000,
      recipientEmail: 'ada@example.com',
      display: { title: 'Gift card' },
    },
    listPrice: 10000,
    off: 0,
    facts: {
      issues: 'gift_card',
      giftRecipientEmail: 'ada@example.com',
      traits: { quantityFixed: true },
    },
  },
  'a configured bundle': {
    input: {
      kind: 'configured-bundle',
      productVariationId: 'var-pair',
      productSlug: 'pair',
      choices: [
        { candidateVariationId: 'var-a', units: 1 },
        { candidateVariationId: 'var-b', units: 1 },
      ],
      expectedUnitPriceCents: 13500,
      display: { title: 'Pair', unitPrice: 13500 },
    },
    listPrice: 13500,
    off: 1350,
    facts: {
      configurationKey: 'key',
      components: [component('var-a', 'Syrah'), component('var-b', 'Grenache')],
    },
  },
  'a ticket': {
    input: {
      productId: 'brunch',
      purchaseOptionId: 'var-general',
      event,
      display: { title: 'Brunch', unitPrice: 12500 },
    },
    listPrice: 12500,
    off: 1250,
    facts: { issues: 'ticket', event },
  },
};

interface Item extends Case {
  id: string;
  variationId: string;
  quantity: number;
}

class Platform {
  items: Item[] = [];
  /** What the next add buys. */
  selling = CASES.wine;
  failsQuotes = false;
  /** When set, a quote answers when this settles. */
  quoteAnswers: Promise<void> | null = null;
  private sum = (of: (item: Item) => number) =>
    this.items.reduce((total, item) => total + of(item) * item.quantity, 0);
  subtotal = () => this.sum((item) => item.listPrice);
  discount = () => this.sum((item) => item.off);

  fetch = async (url: string, init: RequestInit = {}) => {
    const request = `${init.method ?? 'GET'} ${url.slice(BASE.length)}`;
    const body = init.body ? JSON.parse(init.body as string) : {};
    if (request === 'POST /carts/current/items') {
      const variationId = body.productVariationId ?? 'var-card';
      const id = `item-${variationId}`;
      this.items.push({ ...this.selling, id, variationId, quantity: body.quantity ?? 1 });
      return Response.json({ itemId: id, unitPriceCents: 1, priceNotice: null });
    }
    if (request.startsWith('PATCH')) {
      this.items = this.items.map((item) =>
        url.endsWith(item.id) ? { ...item, quantity: body.quantity } : item,
      );
      return Response.json({});
    }
    if (request === 'POST /checkout/quote') {
      await this.quoteAnswers;
      if (this.failsQuotes) return Response.json({ message: 'PLATFORM' }, { status: 500 });
      const promotion = { id: 'promo', name: 'Cellar Club', description: '' };
      const applied = this.discount() > 0 ? [promotion] : [];
      const calculation = {
        subtotal: this.subtotal(),
        totalDiscount: this.discount(),
        appliedPromotions: applied.map(() => ({ promotion, discountAmount: this.discount() })),
        promotionDisplay: {
          progress: [],
          appliedPromotions: applied.map((each) => ({ ...each, hasFreeShipping: false })),
        },
      };
      return Response.json({ drafts: [{ calculation, items: [] }], combined: { itemCount: 1 } });
    }
    return Response.json({
      id: 'draft',
      subtotal: this.subtotal() - this.discount(),
      items: this.items.map((item) => ({
        kind: 'catalog',
        issues: 'none',
        parentItemId: null,
        id: item.id,
        productVariationId: item.variationId,
        productSlug: 'slug',
        name: 'Name',
        quantity: item.quantity,
        listPrice: item.listPrice,
        basePrice: item.listPrice,
        price: item.listPrice - item.off,
        ...item.facts,
      })),
    });
  };
}

let platform: Platform;
let root: Root;
let container: HTMLElement;

const settle = () => act(() => vi.advanceTimersByTimeAsync(1500));

/** A page load: a new store over the same saved cart, with the drawer open. */
async function loadPage() {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  cartStore.configure({
    adapter: createStorefrontApiCartAdapter({
      baseUrl: BASE,
      publishableKey: 'pk_test',
      fetcher: platform.fetch as unknown as typeof fetch,
      tokenStorage: { getCartToken: () => 't', setCartToken: () => {}, clearCartToken: () => {} },
    }),
    initialCart: null,
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(CartSidebar, { theme: exampleCartSidebarThemes.noir })));
  act(() => cartStore.openSidebar());
  await settle();
}

async function add(name: string, store: Partial<Case> = {}) {
  platform.selling = { ...CASES[name], ...store };
  await act(async () => {
    void cartStore.addItem(CASES[name].input);
  });
  await settle();
}

async function more() {
  act(() => container.querySelector<HTMLButtonElement>('[aria-label^="Increase"]')?.click());
  await settle();
}

const text = (selector: string) =>
  [...container.querySelectorAll(selector)].map((each) => each.textContent);

const cents = (shown: string | null | undefined) =>
  shown == null ? undefined : Math.round(Number(shown.replace(/[^\d.]/g, '')) * 100);

/** Every amount a shopper or a site reads: the drawer's, and the cart's own. */
function money() {
  const { cart } = cartStore.getSnapshot();
  const [subtotal, total] = text('.pgc-total-sub');
  return {
    linePrices: text('.pgc-price').map(cents),
    subtotal: cents(subtotal),
    saved: cents(text('.pgc-total-save span')[1]) ?? 0,
    total: cents(total) ?? cents(subtotal),
    cartSubtotal: cart?.subtotal,
    cartCount: cart?.itemCount,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  platform = new Platform();
});

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe("the drawer's money is the checkout quote's, before and after a reload", () => {
  for (const [name, { listPrice, off }] of Object.entries(CASES)) {
    it(`for ${name}`, async () => {
      await loadPage();
      await add(name);
      const quoted = {
        linePrices: [listPrice],
        subtotal: listPrice,
        saved: off,
        total: listPrice - off,
        cartSubtotal: listPrice,
        cartCount: 1,
      };
      expect(money()).toEqual(quoted);

      await loadPage();
      expect(money()).toEqual(quoted);
    });
  }

  it('for a cart of all of them, changed after the reload', async () => {
    await loadPage();
    for (const name of ['wine', 'a bundle', 'a gift card', 'a configured bundle', 'a ticket'])
      await add(name);
    const before = money();
    expect(before.subtotal).toBe(platform.subtotal());
    expect(before.total).toBe(platform.subtotal() - platform.discount());

    await loadPage();
    expect(money()).toEqual(before);

    await more();
    expect(platform.items[0].quantity).toBe(2);
    expect(money().subtotal).toBe(platform.subtotal());
    expect(money().saved).toBe(platform.discount());
    expect(money().total).toBe(platform.subtotal() - platform.discount());
  });
});

describe("when the store's price is not the one the page shows", () => {
  const PAGE = { linePrices: [5200], cartSubtotal: 5200, cartCount: 1 };

  for (const [what, off] of [
    ['a promotion', 460],
    ['no promotion', 0],
  ] as const)
    it(`takes every amount from the quote, with ${what}`, async () => {
      await loadPage();
      await add('wine', { listPrice: 4600, off });
      const quoted = { subtotal: 4600, saved: off, total: 4600 - off };
      expect(money()).toEqual({ ...PAGE, ...quoted });

      await loadPage();
      expect(money()).toEqual({ linePrices: [4600], cartSubtotal: 4600, cartCount: 1, ...quoted });
    });

  it('adds up the lines, with no saving, while a quote is pending or after it fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await loadPage();
    await add('wine', { listPrice: 4600, off: 460 });
    expect(money().total).toBe(4140);

    let answer = () => {};
    platform.quoteAnswers = new Promise((resolve) => {
      answer = resolve;
    });
    await more();
    const lines = { ...PAGE, cartSubtotal: 10400, cartCount: 2 };
    expect(money()).toEqual({ ...lines, subtotal: 10400, saved: 0, total: 10400 });

    platform.failsQuotes = true;
    answer();
    await settle();
    expect(logged).toHaveBeenCalledOnce();
    expect(money()).toEqual({ ...lines, subtotal: 10400, saved: 0, total: 10400 });

    platform.failsQuotes = false;
    await more();
    expect(money().subtotal).toBe(3 * 4600);
    expect(money().total).toBe(3 * 4140);
    logged.mockRestore();
  });
});
