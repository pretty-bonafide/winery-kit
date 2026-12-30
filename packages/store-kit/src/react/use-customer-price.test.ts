// The list cards of a customer with a price of her own ($40, where retail is
// $48): the hook, the add from a card and the drawer, over the shared session
// and the real clients with a pretend store. The numbers in the titles are the
// approved cases of WINE-8684.
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { track } from '../analytics/tracker.js';
import { cartStore } from '../cart/cart-store.js';
import { resetCartTokenSignOutForTests } from '../cart/cart-token-sign-out.js';
import { customerPriceStore } from '../storefront-api/customer-price-store.js';
import { customerSessionStore } from '../storefront-api/customer-session-store.js';
import { resetPageSignOutForTests } from '../storefront-api/page-sign-out.js';
import CartRuntime from './CartRuntime.js';
import { CartSidebar } from './CartSidebar.js';
import { exampleCartSidebarThemes } from './cart-sidebar-example-themes.js';
import {
  type CustomerPriceResult,
  type FailedPricesResult,
  useCustomerPrice,
  useFailedPrices,
} from './use-customer-price.js';
import { usePurchaseAction } from './use-purchase-action.js';

vi.mock('../analytics/tracker.js', () => ({ track: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal(
  'IntersectionObserver',
  class {
    constructor(private see: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() {
      this.see([{ isIntersecting: true }]);
    }
    disconnect() {}
  },
);

const STORE = {
  baseUrl: 'https://store.example.com/api/public/v1',
  publishableKey: 'pk_test',
  showCustomerPrices: true,
};
const SESSION = 'GET /auth/session';
const PRICES = 'POST /pricing/base';
type Row = { variationId: string } & Record<string, unknown>;

const store = {
  customer: 'cus_1' as string | null,
  session: {} as object,
  /** The own prices by size; every other size is $48, retail. */
  own: {} as Record<string, number>,
  /** Sizes the answer leaves out. */
  missing: [] as string[],
  signedIn: undefined as boolean | undefined,
  /** Seconds until the answer; a failure; or never. */
  answers: {} as Record<string, number | 'fails' | 'never'>,
  calls: [] as string[],
  /** The sizes of each price request. */
  asked: [] as string[][],
};
const count = (key: string) => store.calls.filter((call) => call === key).length;

async function answer(input: RequestInfo | URL, init: RequestInit = {}) {
  const key = `${init.method ?? 'GET'} ${String(input).replace(STORE.baseUrl, '')}`;
  store.calls.push(key);
  const ids: string[] = init.body ? (JSON.parse(String(init.body)).variationIds ?? []) : [];
  if (key === PRICES) store.asked.push(ids);
  const body = bodyOf(key, ids);
  const how = store.answers[key] ?? 0;
  if (how === 'never') return new Promise<Response>(() => {});
  if (how === 'fails') return Response.json({}, { status: 500 });
  if (how > 0) await new Promise((resolve) => setTimeout(resolve, how * 1000));
  return body ? Response.json(body) : Response.json({}, { status: 404 });
}

function bodyOf(key: string, ids: string[]) {
  switch (key) {
    case SESSION:
      return store.customer
        ? { status: 'authenticated', customer: { id: store.customer }, ...store.session }
        : { status: 'anonymous' };
    case PRICES:
      return {
        signedIn: store.signedIn ?? store.customer !== null,
        prices: ids
          .filter((id) => !store.missing.includes(id))
          .map((variationId): Row => {
            const own = store.own[variationId];
            const base = own ? { basePrice: own, basePriceKind: 'custom' } : {};
            return { variationId, retailPrice: 4800, ...base };
          }),
      };
    case 'POST /auth/logout':
      store.customer = null;
      return {};
    default:
      return null;
  }
}

let root: Root | null = null;
let list: FailedPricesResult;
let buttons: Record<string, () => void>;
let reload: ReturnType<typeof vi.spyOn>;
/** Every amount a card named since the page loaded. */
let named: Set<string>;

interface CardProps {
  name: string;
  /** Default: one size, named as the card. */
  sizes?: string[] | null;
}

function Card({ name, sizes = [name] }: CardProps) {
  const price = useCustomerPrice({ storefrontApi: STORE, variationIds: sizes ?? undefined });
  const input = {
    productId: name,
    purchaseOptionId: sizes?.[0],
    variantId: sizes?.[0],
    quantity: 1,
    display: { title: name, unitPrice: 4800 },
  };
  const action = usePurchaseAction({ input, customerPrice: price });
  buttons[name] = action.submit;
  const { shown } = price;
  const text = !shown
    ? "the site's own"
    : shown.kind === 'own'
      ? `Your price ${shown.price}, ${shown.retailNote}`
      : shown.kind === 'retail'
        ? shown.price
        : shown.kind;
  for (const amount of text.match(/\$\d+/g) ?? []) named.add(amount);
  return createElement('output', { ref: action.viewRef }, text);
}

function List({ cards }: { cards: CardProps[] }) {
  list = useFailedPrices(STORE);
  return createElement(
    Fragment,
    null,
    cards.map((card) => createElement(Card, { key: card.name, ...card })),
  );
}

const render = (cards: CardProps[]) =>
  act(async () =>
    root?.render(
      createElement(
        Fragment,
        null,
        createElement(CartRuntime, { key: 'runtime', storefrontApi: STORE }),
        createElement(List, { key: 'list', cards }),
        createElement(CartSidebar, { key: 'drawer', theme: exampleCartSidebarThemes.noir }),
      ),
    ),
  );
async function loadPage(cards: CardProps[] = [{ name: 'cab' }, { name: 'syrah' }], wait = 100) {
  named = new Set();
  buttons = {};
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await render(cards);
  await pass(wait);
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const shown = () => [...document.querySelectorAll('output')].map((each) => each.textContent);
const retry = async (wait = 100) => {
  act(() => list.retry());
  await pass(wait);
};
const HERS = 'Your price $40, Retail price $48';

let visibility: DocumentVisibilityState = 'visible';
const turn = (next: DocumentVisibilityState) =>
  act(() => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', answer);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
  vi.mocked(track).mockClear();
  visibility = 'visible';
  Object.assign(store, {
    customer: 'cus_1',
    session: { customPricesEnabled: true },
    own: { cab: 4000 },
    missing: [],
    signedIn: undefined,
    answers: {},
    calls: [],
    asked: [],
  });
  window.localStorage.clear();
});

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  resetCartTokenSignOutForTests();
  resetPageSignOutForTests();
  customerSessionStore.reset();
  customerPriceStore.reset();
  cartStore.configure({ initialCart: null });
  cartStore.closeSidebar();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('what a card shows', () => {
  it('28: a visitor sees the site’s own price once the session answered, and nothing is asked', async () => {
    store.customer = null;
    store.answers[SESSION] = 1;
    await loadPage();
    expect(shown()).toEqual(['loading', 'loading']);
    await pass(7000);
    expect(shown()).toEqual(["the site's own", "the site's own"]);
    expect([count(SESSION), count(PRICES), list.somePricesFailed]).toEqual([1, 0, false]);
  });

  it.each([
    ['off', { customPricesEnabled: false }],
    ['missing', {}],
  ])('38: with the switch %s a customer does too', async (_what, session) => {
    store.session = session;
    await loadPage();
    expect(shown()).toEqual(["the site's own", "the site's own"]);
    expect(count(PRICES)).toBe(0);
  });

  it('29, 30, 39, 40: her price with retail beside it, never retail first, and plain retail beside that', async () => {
    store.answers[PRICES] = 1;
    await loadPage();
    expect([shown(), [...named]]).toEqual([['loading', 'loading'], []]);
    await pass(1100);
    expect(shown()).toEqual([HERS, '$48']);
  });

  it('more sizes: the lowest price, with "from"', async () => {
    store.own = { cab: 4000, half: 2500 };
    await loadPage([{ name: 'cab', sizes: ['cab', 'half', 'magnum'] }]);
    expect(shown()).toEqual(['Your price from $25, Retail price $48']);
  });

  it('without a storefront API it shows the site’s own price', async () => {
    let result: CustomerPriceResult | undefined;
    let failed: FailedPricesResult | undefined;
    function Mock() {
      result = useCustomerPrice({ variationIds: ['cab'] });
      failed = useFailedPrices();
      return null;
    }
    root = createRoot(document.createElement('div'));
    await act(async () => root?.render(createElement(Mock)));
    await pass(7000);
    expect([result?.shown, failed?.somePricesFailed]).toEqual([undefined, false]);
  });
});

describe('one request for the list', () => {
  const wines = (total: number, from = 0): CardProps[] =>
    Array.from({ length: total }, (_, index) => ({ name: `wine-${from + index}` }));

  it('100 cards make one request, and a size on two cards is in it once', async () => {
    await loadPage([...wines(100), { name: 'again', sizes: ['wine-0', 'wine-1'] }]);
    expect(store.asked.map((ids) => ids.length)).toEqual([100]);
    expect(new Set(shown())).toEqual(new Set(['$48']));
  });

  it('more than 500 sizes go in requests of 500', async () => {
    await loadPage(wines(1100));
    expect(store.asked.map((ids) => ids.length)).toEqual([500, 500, 100]);
    expect(shown()).not.toContain('failed');
  });

  it('cards that arrive one by one: 50 ms together, and no size twice', async () => {
    await loadPage(wines(1), 0);
    for (const [total, wait] of [
      [2, 20],
      [3, 20],
      [4, 100],
      [5, 100],
    ]) {
      await render(wines(total));
      await pass(wait);
    }
    expect(store.asked).toEqual([['wine-0', 'wine-1', 'wine-2', 'wine-3'], ['wine-4']]);
    // Another page of the list, and back.
    await render(wines(2, 50));
    await pass(100);
    await render(wines(5));
    await pass(100);
    expect(shown()).toEqual(['$48', '$48', '$48', '$48', '$48']);
    expect(store.asked.slice(2)).toEqual([['wine-50', 'wine-51']]);
  });

  it('sizes named before the session answered go together once it has', async () => {
    store.answers[SESSION] = 2;
    await loadPage(wines(2));
    await render(wines(3));
    await pass(2100);
    expect(store.asked).toEqual([['wine-0', 'wine-1', 'wine-2']]);
  });

  it('a card that doesn’t know its sizes yet waits for them', async () => {
    await loadPage([{ name: 'cab', sizes: null }], 3000);
    expect([shown(), count(PRICES)]).toEqual([['loading'], 0]);
    await render([{ name: 'cab' }]);
    await pass(100);
    expect(shown()).toEqual([HERS]);
  });
});

describe('36: a price that didn’t load', () => {
  it('a failed request: every card says so, and one Try again asks for all in one request', async () => {
    store.answers[PRICES] = 'fails';
    await loadPage();
    expect([shown(), list.somePricesFailed]).toEqual([['failed', 'failed'], true]);
    delete store.answers[PRICES];
    await retry();
    expect([shown(), list.somePricesFailed]).toEqual([[HERS, '$48'], false]);
    expect(store.asked).toEqual([
      ['cab', 'syrah'],
      ['cab', 'syrah'],
    ]);
  });

  it('a size that is missing from a good answer is never retail, and only that card asks again', async () => {
    store.missing = ['magnum'];
    await loadPage([{ name: 'cab', sizes: ['cab', 'magnum'] }, { name: 'syrah' }]);
    expect([shown(), list.somePricesFailed]).toEqual([['failed', '$48'], true]);
    store.missing = [];
    await retry();
    expect(shown()).toEqual(['Your price from $40, Retail price $48', '$48']);
    expect(store.asked[1]).toEqual(['magnum']);
  });

  it('six seconds for the session, the gathering and the request together; a late price is not used', async () => {
    Object.assign(store.answers, { [SESSION]: 4, [PRICES]: 3 });
    await loadPage(undefined, 5900);
    expect(shown()).toEqual(['loading', 'loading']);
    await pass(200);
    expect(shown()).toEqual(['failed', 'failed']);
    await pass(5000);
    expect([shown(), [...named]]).toEqual([['failed', 'failed'], []]);
    store.answers[PRICES] = 5.5;
    await retry(5700);
    expect(shown()).toEqual([HERS, '$48']);
  });

  it('a card whose sizes never come says so too', async () => {
    await loadPage([{ name: 'cab', sizes: null }], 6100);
    expect([shown(), list.somePricesFailed]).toEqual([['failed'], true]);
    await retry();
    expect([shown(), list.somePricesFailed]).toEqual([['loading'], false]);
    await render([{ name: 'cab' }]);
    await pass(100);
    expect(shown()).toEqual([HERS]);
  });

  it('a message above the list goes when the cards it is about do', async () => {
    store.missing = ['syrah'];
    await loadPage();
    expect(list.somePricesFailed).toBe(true);
    await render([{ name: 'cab' }]);
    expect(list.somePricesFailed).toBe(false);
  });

  it('a failed session read: everyone reads it, and Try again reads the session', async () => {
    store.answers[SESSION] = 'fails';
    await loadPage();
    expect([shown(), list.somePricesFailed]).toEqual([['failed', 'failed'], true]);
    delete store.answers[SESSION];
    await retry();
    expect(shown()).toEqual([HERS, '$48']);
    expect(count(SESSION)).toBe(2);
  });

  it('prices answered as to a visitor are not hers, and the session is asked again', async () => {
    store.signedIn = false;
    await loadPage();
    expect([shown(), [...named], count(SESSION)]).toEqual([['failed', 'failed'], [], 2]);
    store.signedIn = undefined;
    await retry();
    expect(shown()).toEqual([HERS, '$48']);

    store.customer = null;
    await render([{ name: 'cab' }, { name: 'rose' }]);
    await pass(100);
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('a page that is hidden, left or signed out', () => {
  it('no amount while it is away, and the same customer’s prices are asked for again, in one batch', async () => {
    await loadPage();
    turn('hidden');
    expect(shown()).toEqual(['loading', 'loading']);
    await pass(60_000);
    expect(shown()).toEqual(['loading', 'loading']);
    turn('visible');
    await pass(100);
    expect(shown()).toEqual([HERS, '$48']);
    expect([count(SESSION), store.asked]).toEqual([
      2,
      [
        ['cab', 'syrah'],
        ['cab', 'syrah'],
      ],
    ]);
  });

  it.each([
    ['while the page is away', 2],
    ['before the page leaves', 0],
  ])('more wines answered for another customer %s are not hers after Back', async (_when, delay) => {
    await loadPage([{ name: 'cab' }]);
    // In a second window Ben signs in, and this page, still seen, loads more.
    Object.assign(store, { customer: 'cus_2', own: { rose: 3800 } });
    store.answers[PRICES] = delay;
    await render([{ name: 'cab' }, { name: 'rose' }]);
    await pass(100);
    act(() => void window.dispatchEvent(new Event('pagehide')));
    turn('hidden');
    Object.assign(store, { customer: 'cus_1', own: { cab: 4000 } });
    store.answers[PRICES] = 0;
    await pass(3000);
    named.clear();
    turn('visible');
    act(() => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    });
    await pass(100);
    expect(shown()).toEqual([HERS, '$48']);
    expect([...named]).not.toContain('$38');
    expect(reload).not.toHaveBeenCalled();
  });

  it('hidden while the sizes are gathered: they are asked for once it is back', async () => {
    await loadPage(undefined, 10);
    turn('hidden');
    await pass(60_000);
    expect(count(PRICES)).toBe(0);
    turn('visible');
    await pass(100);
    expect(shown()).toEqual([HERS, '$48']);
  });

  it('51, 52: for another customer, or none, the page reloads and names no amount', async () => {
    await loadPage();
    turn('hidden');
    store.customer = 'cus_2';
    named.clear();
    turn('visible');
    await pass(100);
    expect(reload).toHaveBeenCalledOnce();
    expect([...named]).toEqual([]);
  });

  it('37: signing out while a request is under way: the answer is not used, and nothing of hers is left', async () => {
    store.answers[PRICES] = 1;
    await loadPage();
    await act(async () => customerSessionStore.signOut());
    await pass(3000);
    expect([shown(), [...named]]).toEqual([["the site's own", "the site's own"], []]);
    expect(customerPriceStore.getSnapshot().prices.size).toBe(0);
  });

  it('37: after signing out no $40 is left, on the page or in storage', async () => {
    await loadPage();
    expect(shown()[0]).toBe(HERS);
    await act(async () => customerSessionStore.signOut());
    await pass(100);
    expect(shown()).toEqual(["the site's own", "the site's own"]);
    const { prices } = customerPriceStore.getSnapshot();
    const kept = [document.body.innerHTML, [...prices], { ...localStorage }, { ...sessionStorage }];
    expect(JSON.stringify(kept)).not.toMatch(/\$40|4000/);
  });
});

describe('an add from a card', () => {
  const drawer = () => [...document.querySelectorAll('.pgc-price')].map((each) => each.textContent);

  it('opens the drawer with the price the card shows', async () => {
    await loadPage();
    await act(async () => buttons.cab());
    expect(drawer()).toEqual(['$40']);
  });

  it('hands over no price while it isn’t known: the line waits', async () => {
    store.answers[PRICES] = 'fails';
    await loadPage();
    await act(async () => buttons.cab());
    expect(document.querySelector('.pgc-lines')?.textContent).not.toMatch(/\$\d/);
  });

  it('hands over no price a card didn’t show, though one of its sizes has one', async () => {
    store.missing = ['magnum'];
    await loadPage([{ name: 'cab', sizes: ['cab', 'magnum'] }]);
    expect(shown()).toEqual(['failed']);
    await act(async () => buttons.cab());
    const lines = document.querySelector('.pgc-lines')?.textContent;
    expect(lines).toContain('cab');
    expect(lines).not.toMatch(/\$\d/);
  });

  it('is as before for a visitor, and a view keeps the price it always had', async () => {
    store.customer = null;
    await loadPage([{ name: 'cab' }]);
    await act(async () => buttons.cab());
    expect(drawer()).toEqual(['$48']);
    const views = vi
      .mocked(track)
      .mock.calls.flatMap(([event]) => (event.type === 'product_viewed' ? [event.priceCents] : []));
    expect(views).toEqual([4800]);
  });
});
