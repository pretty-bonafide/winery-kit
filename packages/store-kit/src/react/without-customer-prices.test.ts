// A site without `showCustomerPrices`: whatever the winery has switched on, and
// also when the sign-in can't be read, its wine page asks and shows what it did in
// 0.21.0. The requests and prices below are what 0.21.0 gave for this same test,
// which then had no list card in it.
import { act, createElement, Fragment, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cartStore } from '../cart/cart-store.js';
import { resetCartTokenSignOutForTests } from '../cart/cart-token-sign-out.js';
import { customerPriceStore } from '../storefront-api/customer-price-store.js';
import { customerSessionStore } from '../storefront-api/customer-session-store.js';
import CartRuntime from './CartRuntime.js';
import { useCustomerPrice, useFailedPrices } from './use-customer-price.js';
import { usePurchasePanel } from './use-purchase-panel.js';

vi.mock('../analytics/tracker.js', () => ({ track: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal(
  'IntersectionObserver',
  class {
    observe() {}
    disconnect() {}
  },
);

const STORE = { baseUrl: 'https://store.example.com/api/public/v1', publishableKey: 'pk_test' };
/** The same store on a site that shows customers their own prices. */
const SHOWS = { ...STORE, showCustomerPrices: true };
type Island = { storefrontApi?: typeof STORE };
const VARIATION = { id: 'var-1', sku: 'cab', price: 4800, isDefault: true, unitName: 'Bottle' };
const PRODUCT = {
  id: 'prod',
  slug: 'cabernet',
  name: 'Estate Cabernet',
  defaultVariation: VARIATION,
  variations: [VARIATION],
};
vi.mock('../storefront-api/products.js', () => ({
  fetchStorefrontProductBySlug: async () => PRODUCT,
}));

type Session = 'visitor' | 'customer' | 'fails' | 'never';
let session: Session;
let calls: string[];

async function answer(input: RequestInfo | URL, init: RequestInit = {}) {
  const key = `${init.method ?? 'GET'} ${String(input).replace(STORE.baseUrl, '')}`;
  calls.push(key);
  switch (key) {
    case 'GET /auth/session':
      if (session === 'never') return new Promise<Response>(() => {});
      if (session === 'fails') return Response.json({}, { status: 500 });
      return Response.json(
        session === 'customer'
          ? { status: 'authenticated', customer: { id: 'cus_1' }, customPricesEnabled: true }
          : { status: 'anonymous' },
      );
    case 'POST /purchase-context':
      return Response.json({
        signedIn: session === 'customer',
        pricing: [
          {
            variationId: 'var-1',
            retailPrice: 4800,
            customerPrice: 4320,
            savings: { amount: 480, basisPoints: 1000 },
            basePrice: 4000,
            basePriceKind: 'custom',
            appliedPromotions: [],
          },
        ],
        memberships: [],
        availability: [],
      });
    case 'POST /pricing/base':
      return Response.json({
        signedIn: session === 'customer',
        prices: [
          { variationId: 'var-1', retailPrice: 4800, basePrice: 4000, basePriceKind: 'custom' },
        ],
      });
    case 'GET /carts/current':
      return Response.json({ id: 'draft', items: [] });
    default:
      return Response.json({}, { status: 404 });
  }
}

let root: Root | null = null;
let panel: ReturnType<typeof usePurchasePanel>;
/** Each different text of the wine page's price, in order. */
let prices: string[];
/** The same of a list card. */
let cards: string[];

function Panel({ storefrontApi = STORE }: Island) {
  panel = usePurchasePanel({
    storefrontApi,
    slug: 'cabernet',
    cartSeed: { slug: 'cabernet', title: 'Estate Cabernet' },
    fallbackPriceLabel: '$48',
  });
  const { price, retailPrice } = panel.view.summary;
  const text = [price, retailPrice].filter(Boolean).join(' was ');
  if (prices.at(-1) !== text) prices.push(text);
  return null;
}

function Card({ storefrontApi = STORE }: Island) {
  const { shown } = useCustomerPrice({ storefrontApi, variationIds: ['var-1'] });
  const { somePricesFailed } = useFailedPrices(storefrontApi);
  const text = somePricesFailed ? 'failed' : (shown?.kind ?? "the site's own price");
  if (cards.at(-1) !== text) cards.push(text);
  return null;
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const render = (...islands: ReactElement[]) =>
  act(async () => {
    root ??= createRoot(document.body.appendChild(document.createElement('div')));
    root.render(createElement(Fragment, null, ...islands));
  });
async function loadPage() {
  await render(
    createElement(CartRuntime, { key: 'runtime', storefrontApi: STORE }),
    createElement(Panel, { key: 'panel' }),
    createElement(Card, { key: 'card' }),
  );
  await pass(7000);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', answer);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  [calls, prices, cards] = [[], [], []];
  localStorage.clear();
  localStorage.setItem('wine_turbo_public_cart_token', 'token');
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  resetCartTokenSignOutForTests();
  customerPriceStore.reset();
  customerSessionStore.reset();
  cartStore.configure({ initialCart: null });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const turn = (state: DocumentVisibilityState) =>
  act(() => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
  });

for (const [who, title] of [
  ['visitor', 'a visitor'],
  ['customer', 'a customer of a winery with custom prices on'],
  ['fails', 'the session read fails'],
  ['never', 'the session read never answers'],
] as const)
  it(`${title}: the requests and the prices of 0.21.0, public price first`, async () => {
    session = who;
    await loadPage();
    turn('hidden');
    turn('visible');
    await pass(1000);
    expect(calls).toEqual(['GET /carts/current', 'GET /auth/session', 'POST /purchase-context']);
    expect(prices).toEqual(['$48', '$43.20 was $48']);
    expect(panel.addInput?.display?.unitPrice).toBe(4800);
    expect(cards).toEqual(["the site's own price"]);
  });

it('a card alone reads no session and asks for no price', async () => {
  session = 'customer';
  await render(createElement(Card));
  await pass(7000);
  expect(calls).toEqual([]);
  expect(cards).toEqual(["the site's own price"]);
});

// One island with the setting turns it on for the page, whichever starts first.
const panelWith = createElement(Panel, { key: 'panel', storefrontApi: SHOWS });
const cardWith = createElement(Card, { key: 'card', storefrontApi: SHOWS });
const panelWithout = createElement(Panel, { key: 'panel' });
const cardWithout = createElement(Card, { key: 'card' });
for (const [what, first, second] of [
  ['the panel has it and starts first', panelWith, cardWithout],
  ['the panel has it and starts last', cardWithout, panelWith],
  ['the card has it and starts first', cardWith, panelWithout],
  ['the card has it and starts last', panelWithout, cardWith],
] as const)
  for (const wait of [0, 1000])
    it(`${what}, ${wait} ms apart: both show the customer's own price`, async () => {
      session = 'customer';
      await render(first);
      await pass(wait);
      await render(first, second);
      await pass(1000);
      expect(panel.view.summary.shown).toMatchObject({ kind: 'own', cents: 4000 });
      expect(panel.addInput?.display?.unitPrice).toBe(4000);
      expect(cards.at(-1)).toBe('own');
      expect(calls.filter((call) => call === 'POST /pricing/base')).toHaveLength(1);
    });

it.each([
  [panelWith, cardWithout],
  [cardWithout, panelWith],
])('with the setting on one island a failed session read is told on both', async (...islands) => {
  session = 'fails';
  await render(...islands);
  await pass(1000);
  expect([panel.view.summary.shown?.kind, cards.at(-1)]).toEqual(['failed', 'failed']);
});
