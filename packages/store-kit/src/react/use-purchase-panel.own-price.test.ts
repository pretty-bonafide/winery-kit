// The wine page of a customer with a price of her own ($40, where retail is
// $48): the purchase panel and the drawer, the shared session and the real
// clients over a pretend store. Only the public product read is mocked. The
// numbers in the titles are the approved cases of WINE-8684.
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cartStore } from '../cart/cart-store.js';
import { resetCartTokenSignOutForTests } from '../cart/cart-token-sign-out.js';
import { customerSessionStore } from '../storefront-api/customer-session-store.js';
import CartRuntime from './CartRuntime.js';
import { CartSidebar } from './CartSidebar.js';
import { exampleCartSidebarThemes } from './cart-sidebar-example-themes.js';
import { type UsePurchasePanelOptions, usePurchasePanel } from './use-purchase-panel.js';

const mocks = vi.hoisted(() => ({ fetchProduct: vi.fn() }));
vi.mock('../analytics/tracker.js', () => ({ track: vi.fn() }));
vi.mock('../storefront-api/products.js', () => ({
  fetchStorefrontProductBySlug: mocks.fetchProduct,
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

const BOTTLE = { id: 'var-1', sku: 'cab', price: 4800, isDefault: true, unitName: 'Bottle' };
const MAGNUM = { id: 'var-2', sku: 'mag', price: 9600, unitName: 'Magnum' };
const PRODUCT = {
  id: 'prod',
  slug: 'cabernet',
  name: 'Estate Cabernet',
  defaultVariation: BOTTLE,
  variations: [BOTTLE],
};
const STORE = {
  baseUrl: 'https://store.example.com/api/public/v1',
  publishableKey: 'pk_test',
  showCustomerPrices: true,
};
const SESSION = 'GET /auth/session';
const CONTEXT = 'POST /purchase-context';

type Row = Record<string, unknown>;
const row = (fields: Row = {}): Row => ({
  variationId: 'var-1',
  retailPrice: 4800,
  customerPrice: 4800,
  savings: null,
  appliedPromotions: [],
  ...fields,
});
const own = (fields: Row = {}) =>
  row({ basePrice: 4000, basePriceKind: 'custom', customerPrice: 4000, ...fields });

const store = {
  customer: 'cus_1' as string | null,
  session: {} as Row,
  pricing: [] as Row[],
  /** The sign-in ran out: the prices are answered as to a visitor. */
  hasRunOut: false,
  /** Seconds until the answer; a failure; or never. */
  answers: {} as Record<string, number | 'fails' | 'never'>,
  calls: [] as string[],
};
const count = (key: string) => store.calls.filter((call) => call === key).length;

async function answer(input: RequestInfo | URL, init: RequestInit = {}) {
  const key = `${init.method ?? 'GET'} ${String(input).replace(STORE.baseUrl, '')}`;
  store.calls.push(key);
  // Whoever is signed in now, for a request that carries the cookies.
  const isCustomer = store.customer !== null && init.credentials !== 'omit' && !store.hasRunOut;
  const body = bodyOf(key, isCustomer);
  const how = store.answers[key] ?? 0;
  if (how === 'never') return new Promise<Response>(() => {});
  if (how === 'fails') return Response.json({}, { status: 500 });
  if (how > 0) await new Promise((resolve) => setTimeout(resolve, how * 1000));
  return body ? Response.json(body) : Response.json({}, { status: 404 });
}

function bodyOf(key: string, isCustomer: boolean) {
  switch (key) {
    case SESSION:
      return store.customer
        ? { status: 'authenticated', customer: { id: store.customer }, ...store.session }
        : { status: 'anonymous' };
    case CONTEXT:
      return {
        signedIn: isCustomer,
        pricing: isCustomer ? store.pricing : [row()],
        memberships: [],
        availability: [],
      };
    case 'POST /auth/logout':
      store.customer = null;
      return {};
    case 'GET /carts/current':
      return {
        id: 'draft',
        items: [
          {
            id: 'item-9',
            quantity: 1,
            productVariationId: 'other',
            productSlug: 'syrah',
            name: 'Syrah',
            listPrice: 3900,
            price: 3900,
          },
        ],
      };
    default:
      return null;
  }
}

let root: Root | null = null;
let panel: ReturnType<typeof usePurchasePanel>;
let reload: ReturnType<typeof vi.spyOn>;
/** Every amount the panel named since the page loaded. */
let named: Set<string>;

function Panel(options: Partial<UsePurchasePanelOptions>) {
  panel = usePurchasePanel({
    storefrontApi: STORE,
    slug: 'cabernet',
    cartSeed: { slug: 'cabernet', title: 'Estate Cabernet' },
    fallbackPriceLabel: '$48',
    ...options,
  });
  const { summary, formats = [] } = panel.view;
  const texts = [summary.price, summary.retailPrice, summary.retailNote, summary.promotionNote];
  const text = [...texts, ...formats.flatMap((format) => [format.price, format.retailPrice])]
    .filter(Boolean)
    .join(' | ');
  for (const amount of text.match(/\$\d+/g) ?? []) named.add(amount);
  return createElement('output', null, text);
}

async function loadPage(options: Partial<UsePurchasePanelOptions> = {}, wait = 100) {
  named = new Set();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const parts = [
    createElement(CartRuntime, { key: 'runtime', storefrontApi: STORE }),
    createElement(Panel, { key: 'panel', ...options }),
    createElement(CartSidebar, { key: 'drawer', theme: exampleCartSidebarThemes.noir }),
  ];
  await act(async () => root?.render(createElement(Fragment, null, ...parts)));
  await pass(wait);
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const shown = () => document.querySelector('output')?.textContent;
const kind = () => panel.view.summary.shown?.kind;
const retry = async () => {
  act(() => panel.retryPrice());
  await pass(100);
};

// The events in the order browsers send them.
let visibility: DocumentVisibilityState = 'visible';
const turn = (next: DocumentVisibilityState) => {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
};
const hide = () => act(() => turn('hidden'));
const comeBack = async (wait = 100) => {
  act(() => turn('visible'));
  await pass(wait);
};
const leave = () =>
  act(() => {
    window.dispatchEvent(new Event('pagehide'));
    turn('hidden');
  });
const goBack = async (wait = 100) => {
  act(() => {
    turn('visible');
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  });
  await pass(wait);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', answer);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
  visibility = 'visible';
  Object.assign(store, {
    customer: 'cus_1',
    session: { customPricesEnabled: true },
    pricing: [own()],
    hasRunOut: false,
    answers: {},
    calls: [],
  });
  mocks.fetchProduct.mockImplementation(async () => PRODUCT);
  window.localStorage.clear();
  window.localStorage.setItem('wine_turbo_public_cart_token', 'token');
});

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  resetCartTokenSignOutForTests();
  customerSessionStore.reset();
  cartStore.configure({ initialCart: null });
  cartStore.closeSidebar();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('what the wine page shows', () => {
  it('28, 34: a visitor sees $48 and nothing else, once the session answered', async () => {
    store.customer = null;
    store.answers[SESSION] = 1;
    await loadPage();
    expect([shown(), kind()]).toEqual(['', 'loading']);
    await pass(1000);
    expect([shown(), kind()]).toEqual(['$48', undefined]);
    expect([...named]).toEqual(['$48']);
  });

  it('29, 39, 40: a price of her own with retail beside it, never retail first, nothing struck', async () => {
    store.answers[CONTEXT] = 1;
    await loadPage();
    expect([shown(), kind()]).toEqual(['', 'loading']);
    expect([...named]).toEqual([]);
    await pass(1000);
    expect(shown()).toBe('$40 | Retail price $48');
    expect(panel.view.summary).toMatchObject({ layout: 'member-inline' });
    expect(panel.view.summary.retailPrice).toBeUndefined();
    expect(panel.addInput?.display?.unitPrice).toBe(4000);
  });

  it('30: a promotion on it has a line of its own', async () => {
    const appliedPromotions = [{ id: 'p', name: 'Harvest sale' }];
    const savings = { amount: 800, basisPoints: 2000 };
    store.pricing = [own({ customerPrice: 3200, savings, appliedPromotions })];
    await loadPage();
    expect(shown()).toBe('$40 | Retail price $48 | Harvest sale: $8 off. You pay $32.');
    expect(panel.view.summary.savingsNote).toBeUndefined();
  });

  it('the size buttons name the own price only, and a size without one is retail', async () => {
    mocks.fetchProduct.mockResolvedValue({ ...PRODUCT, variations: [BOTTLE, MAGNUM] });
    const magnum = row({ variationId: 'var-2', retailPrice: 9600, customerPrice: 9600 });
    store.pricing = [own(), magnum];
    await loadPage();
    expect(shown()).toBe('$40 | Retail price $48 | $40 | $96');
    act(() => panel.selectFormat('var-2'));
    expect([shown(), kind()]).toEqual(['$96 | $40 | $96', 'retail']);
  });

  it('33: a site that holds its own session shows its visitor $48 at once', async () => {
    await loadPage({ session: { status: 'anonymous' }, customerContextApi: STORE }, 0);
    expect(count(SESSION)).toBe(0);
    expect([shown()?.startsWith('$'), kind()]).toEqual([true, undefined]);
  });

  for (const [what, session] of [
    ['off', { customPricesEnabled: false }],
    ['missing', {}],
  ] as const)
    it(`38: with the switch ${what} a customer sees what 0.21.0 showed, without a wait or a message`, async () => {
      store.session = session;
      store.pricing = [row({ customerPrice: 4320, savings: { amount: 480, basisPoints: 1000 } })];
      store.answers[CONTEXT] = 1;
      await loadPage();
      expect([shown(), kind()]).toEqual(['$48', undefined]);
      await pass(1000);
      expect(shown()).toBe('$43.20 | $48');
      expect(panel.view.summary.savingsNote).toBe('You save $4.80 (10%)');

      hide();
      leave();
      expect(shown()).toBe('$43.20 | $48');
      await comeBack();
      expect(count(SESSION)).toBe(1);
    });

  it('38: with the switch off a failed read is retail, as before', async () => {
    store.session = {};
    store.answers[CONTEXT] = 'fails';
    await loadPage();
    expect([shown(), kind()]).toEqual(['$48', undefined]);
    expect(panel.addInput?.display?.unitPrice).toBe(4800);
  });
});

describe('36: a price that didn’t load', () => {
  const works = () => {
    expect([shown(), kind()]).toEqual(['', 'failed']);
    expect(panel.addDisabled).toBe(false);
    expect(panel.addInput?.display?.unitPrice).toBeUndefined();
  };

  it('names no amount, leaves the button on, and Try again brings $40', async () => {
    store.answers[CONTEXT] = 'fails';
    await loadPage();
    works();
    await retry();
    works();
    store.answers[CONTEXT] = 1;
    act(() => panel.retryPrice());
    expect([shown(), kind(), panel.addDisabled]).toEqual(['', 'loading', false]);
    await pass(1100);
    expect(shown()).toBe('$40 | Retail price $48');
    expect([...named]).toEqual(['$40', '$48']);
    expect(count(SESSION)).toBe(1);
  });

  it('is also a size that is missing from a good answer', async () => {
    store.pricing = [own({ variationId: 'other' })];
    await loadPage();
    works();
    store.pricing = [own()];
    await retry();
    expect(shown()).toBe('$40 | Retail price $48');
  });

  it('the session and the price together have six seconds, and a late price is not used', async () => {
    Object.assign(store.answers, { [SESSION]: 4, [CONTEXT]: 3 });
    await loadPage({}, 5900);
    expect([kind(), panel.addDisabled]).toEqual(['loading', true]);
    await pass(200);
    works();
    await pass(5000);
    works();
    // Try again has six seconds of its own.
    store.answers[CONTEXT] = 5.5;
    await retry();
    await pass(5500);
    expect(shown()).toBe('$40 | Retail price $48');
  });

  it('a session read that failed says so to everyone, and Try again reads the session', async () => {
    for (const [customer, after] of [
      ['cus_1', '$40 | Retail price $48'],
      [null, '$48'],
    ]) {
      store.customer = customer;
      store.answers[SESSION] = 'fails';
      await loadPage();
      works();
      await retry();
      works();
      delete store.answers[SESSION];
      await retry();
      expect(shown()).toBe(after);
      act(() => root?.unmount());
      document.body.innerHTML = '';
      customerSessionStore.reset();
    }
  });

  it('a session read that never answers: six seconds, then six more for Try again and the price', async () => {
    store.answers[SESSION] = 'never';
    await loadPage({}, 6000);
    works();
    Object.assign(store.answers, { [SESSION]: 4, [CONTEXT]: 'never' });
    act(() => panel.retryPrice());
    await pass(5900);
    expect(kind()).toBe('loading');
    await pass(200);
    works();
  });

  it('a wine that didn’t load is asked for again too', async () => {
    mocks.fetchProduct.mockResolvedValueOnce(null);
    await loadPage({}, 6100);
    expect([shown(), kind()]).toEqual(['', 'failed']);
    await retry();
    expect(shown()).toBe('$40 | Retail price $48');
  });
});

describe('prices answered as to a visitor, on a page that shows a customer', () => {
  it('are not hers: the session is asked again, and Try again brings $40', async () => {
    store.hasRunOut = true;
    await loadPage();
    expect([shown(), kind(), count(SESSION)]).toEqual(['', 'failed', 2]);
    store.hasRunOut = false;
    await retry();
    expect(shown()).toBe('$40 | Retail price $48');
    expect([...named]).toEqual(['$40', '$48']);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reload the page when she is gone', async () => {
    store.answers[SESSION] = 1;
    await loadPage();
    // The session answer is on its way; she signs out before the prices are asked.
    store.customer = null;
    await pass(2100);
    expect(reload).toHaveBeenCalledOnce();
    expect([...named]).toEqual([]);
  });
});

describe('a page that is left or hidden, and comes back', () => {
  const drawer = () => document.querySelector('.pgc-root')?.textContent ?? '';
  const ways = [
    ['the Back button', leave, goBack],
    ['another tab', hide, comeBack],
  ] as const;

  for (const [what, go, back] of ways) {
    it(`${what}: no price of hers is on the page meanwhile, and the same customer’s come back`, async () => {
      await loadPage();
      act(() => cartStore.openSidebar());
      await pass(1500);
      expect(drawer()).toContain('$39');
      go();
      expect([shown(), kind()]).toEqual(['', 'loading']);
      expect(document.body.innerHTML).not.toMatch(/\$\d/);

      store.answers[SESSION] = 1;
      await back(500);
      expect(document.body.innerHTML).not.toMatch(/\$\d/);
      await pass(600);
      expect(shown()).toBe('$40 | Retail price $48');
      expect(drawer()).toContain('$39');
      // One fresh read, sent only once she is known again.
      expect(store.calls.lastIndexOf(CONTEXT)).toBeGreaterThan(store.calls.lastIndexOf(SESSION));
      expect([count(SESSION), count(CONTEXT)]).toEqual([2, 2]);
      expect(reload).not.toHaveBeenCalled();
    });

    for (const [when, delay, before] of [
      ['shown before the page leaves', 0, ['$38', '$48']],
      ['arriving while it is away', 1, []],
    ] as const)
      it(`${what}: a price answered for another customer, ${when}, is not hers`, async () => {
        store.answers[CONTEXT] = 'fails';
        await loadPage();
        // Ben signs in in a second window, and Try again asks for his price.
        store.customer = 'cus_2';
        store.pricing = [own({ basePrice: 3800, customerPrice: 3800 })];
        store.answers[CONTEXT] = delay;
        await retry();
        expect([...named]).toEqual(before);
        go();
        await pass(2000);
        named.clear();

        store.customer = 'cus_1';
        store.pricing = [own()];
        await back(500);
        await pass(1000);
        expect(shown()).toBe('$40 | Retail price $48');
        expect([...named]).toEqual(['$40', '$48']);
        expect([count(SESSION), count(CONTEXT)]).toEqual([2, 3]);
        expect(reload).not.toHaveBeenCalled();
      });

    it(`${what}, after a price that didn’t load: it is asked for again`, async () => {
      store.answers[CONTEXT] = 'fails';
      await loadPage();
      expect(kind()).toBe('failed');
      delete store.answers[CONTEXT];
      go();
      await back();
      expect(shown()).toBe('$40 | Retail price $48');
      expect(count(CONTEXT)).toBe(2);
    });

    it(`${what}, and the check fails: the add still works, also while Try again asks`, async () => {
      await loadPage();
      go();
      store.answers[SESSION] = 'fails';
      await back();
      expect([kind(), panel.addDisabled, count(CONTEXT)]).toEqual(['failed', false, 1]);
      store.answers[SESSION] = 1;
      await retry();
      expect([kind(), panel.addDisabled, count(CONTEXT)]).toEqual(['loading', false, 1]);
      await pass(1000);
      expect(shown()).toBe('$40 | Retail price $48');
      expect(count(CONTEXT)).toBe(2);
    });

    for (const [who, customer] of [
      ['51: nobody', null],
      ['52: another customer', 'cus_2'],
    ] as const)
      it(`${who} is signed in after ${what}: the page reloads, and shows no price before`, async () => {
        await loadPage();
        go();
        store.customer = customer;
        await back();
        expect(reload).toHaveBeenCalledOnce();
        expect(document.body.innerHTML).not.toMatch(/\$\d/);
      });

    it(`${what}, and the check gets no answer: the price didn’t load, and Try again asks`, async () => {
      await loadPage();
      act(() => cartStore.openSidebar());
      await pass(1500);
      for (const how of ['fails', 'never'] as const) {
        go();
        store.answers[SESSION] = how;
        await back(6100);
        expect([shown(), kind()]).toEqual(['', 'failed']);
        expect(document.body.innerHTML).not.toMatch(/\$\d/);
        expect(drawer()).toContain("The price didn't load.");
      }
      delete store.answers[SESSION];
      const button = [...document.querySelectorAll('button')].find(
        (each) => each.textContent === 'Try again',
      );
      act(() => button?.click());
      await pass(100);
      expect(shown()).toBe('$40 | Retail price $48');
      expect(drawer()).toContain('$39');
      expect(reload).not.toHaveBeenCalled();
    });
  }

  it('both moments at once ask once, and an answer from before the page was hidden counts for nothing', async () => {
    await loadPage();
    hide();
    leave();
    store.answers[SESSION] = 1;
    await goBack(0);
    await comeBack(500);
    expect(count(SESSION)).toBe(2);
    hide();
    await pass(1000);
    expect(shown()).toBe('');
    await comeBack(1100);
    expect(shown()).toBe('$40 | Retail price $48');
    expect(count(SESSION)).toBe(3);
  });

  for (const [what, go, back] of ways)
    it(`${what}, before the session answered: nothing of hers shows until she is known again`, async () => {
      store.answers[SESSION] = 1;
      await loadPage();
      go();
      await pass(3000);
      expect([shown(), kind(), [...named]]).toEqual(['', 'loading', []]);
      await back(500);
      expect([...named]).toEqual([]);
      await pass(600);
      expect(shown()).toBe('$40 | Retail price $48');
      expect(count(SESSION)).toBe(2);
    });

  for (const [what, go, back] of ways) {
    it(`${what}, and another customer meanwhile: an answer asked for before it counts for nothing`, async () => {
      store.answers[SESSION] = 2;
      await loadPage();
      go();
      await pass(500);
      store.customer = 'cus_2';
      await back(5000);
      expect([...named]).toEqual([]);
      expect(reload).toHaveBeenCalledOnce();
      expect(count(SESSION)).toBe(2);
    });

    it(`${what}, and back before the answer: the same customer is asked about once more`, async () => {
      store.answers[SESSION] = 2;
      await loadPage();
      go();
      await pass(500);
      await back(1500);
      expect([shown(), [...named], count(SESSION)]).toEqual(['', [], 2]);
      await pass(2100);
      expect(shown()).toBe('$40 | Retail price $48');
      expect([count(SESSION), reload.mock.calls.length]).toEqual([2, 0]);
    });

    it(`${what}, again during that check: it is asked once more, and no price shows before`, async () => {
      store.answers[SESSION] = 2;
      await loadPage();
      go();
      await back(2000);
      expect(count(SESSION)).toBe(2);
      go();
      await pass(500);
      await back(1900);
      expect([[...named], count(SESSION)]).toEqual([[], 3]);
      await pass(300);
      expect(shown()).toBe('$40 | Retail price $48');
      expect(count(SESSION)).toBe(3);
    });
  }

  for (const [who, customer, session] of [
    ['a visitor', null, {}],
    ['a customer with the switch off', 'cus_1', { customPricesEnabled: false }],
    ['a customer with the switch missing', 'cus_1', {}],
  ] as const)
    it(`${who} hides the tab and returns before the answer: nothing more is asked`, async () => {
      Object.assign(store, { customer, session });
      store.answers[SESSION] = 2;
      await loadPage();
      hide();
      await pass(500);
      await comeBack(5000);
      expect(kind()).toBeUndefined();
      hide();
      await comeBack();
      expect([count(SESSION), count(CONTEXT)]).toEqual([1, 1]);
    });

  for (const [what, before, after] of [
    ['on', {}, { customPricesEnabled: true }],
    ['off', { customPricesEnabled: true }, {}],
  ])
    it(`the winery turned the switch ${what} meanwhile: the Back button reloads the page`, async () => {
      store.session = before;
      await loadPage();
      leave();
      store.session = after;
      await goBack();
      expect(reload).toHaveBeenCalledOnce();
    });

  it('hidden while her price loads: it has six seconds again once the page is back', async () => {
    store.answers[CONTEXT] = 5;
    await loadPage({}, 3000);
    hide();
    await pass(60_000);
    expect(kind()).toBe('loading');
    await comeBack(4900);
    expect(kind()).toBe('loading');
    await pass(200);
    expect(shown()).toBe('$40 | Retail price $48');
  });

  it('37, 53: after signing out nothing of hers is left, on the page or in storage', async () => {
    await loadPage();
    await act(async () => customerSessionStore.signOut());
    await pass(100);
    expect([shown(), panel.addDisabled]).toEqual(['$48', false]);
    const kept = [document.body.innerHTML, panel, { ...localStorage }, { ...sessionStorage }];
    expect(JSON.stringify(kept)).not.toMatch(/\$40|4000/);
  });
});
