// The prices `useVariationCommerce` gives a site's own cards, on a page that is
// left while somebody else was signed in when they were read (WINE-8684).
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { customerCommerceStore } from '../storefront-api/customer-commerce-store.js';
import { customerSessionStore } from '../storefront-api/customer-session-store.js';
import CartRuntime from './CartRuntime.js';
import { useVariationCommerce } from './use-customer-commerce.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STORE = {
  baseUrl: 'https://store.example.com/api',
  publishableKey: 'pk_test',
  showCustomerPrices: true,
};
const PROXY = { baseUrl: 'https://site.example.com/api/store', publishableKey: 'pk_test' };
const IDS = ['var-1'];

let session: Record<string, unknown>;
let price: number;
let delay: number;
let sessionFails: boolean;
let calls: string[];
let root: Root;
let shown: ReturnType<typeof useVariationCommerce>;
let visibility: DocumentVisibilityState;

async function answer(input: RequestInfo | URL) {
  const path = String(input).replace(/^.*\/api(\/store)?/, '');
  if (path === '/auth/session')
    return sessionFails ? Response.json({}, { status: 500 }) : Response.json(session);
  if (path !== '/purchase-context') return Response.json({}, { status: 404 });
  calls.push(path);
  const body = {
    pricing: [
      {
        variationId: 'var-1',
        retailPrice: 4800,
        customerPrice: price,
        savings: null,
        appliedPromotions: [],
      },
    ],
    memberships: [],
    availability: [],
  };
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  return Response.json(body);
}

function Site() {
  shown = useVariationCommerce('var-1');
  return null;
}
const pass = (ms = 100) => act(() => vi.advanceTimersByTimeAsync(ms));
const turn = (next: DocumentVisibilityState) =>
  act(() => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  });
const amount = () => shown.pricing?.customerPrice ?? null;

async function loadPage(props: Partial<Parameters<typeof CartRuntime>[0]> = {}) {
  root = createRoot(document.createElement('div'));
  const runtime = createElement(CartRuntime, {
    key: 'runtime',
    storefrontApi: STORE,
    variationIds: IDS,
    ...props,
  });
  const site = createElement(Site, { key: 'site' });
  await act(async () => root.render(createElement(Fragment, null, runtime, site)));
  customerSessionStore.configure({ storefrontApi: STORE });
  await pass();
}

beforeEach(() => {
  vi.useFakeTimers();
  session = { status: 'authenticated', customer: { id: 'anna' }, customPricesEnabled: true };
  price = 3800;
  delay = 0;
  sessionFails = false;
  calls = [];
  visibility = 'visible';
  vi.stubGlobal('fetch', answer);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  act(() => root.unmount());
  customerSessionStore.reset();
  customerCommerceStore.configure({});
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('a price read for another customer is dropped, and read once more for her', async () => {
  await loadPage();
  expect(amount()).toBe(3800);
  turn('hidden');
  expect([amount(), shown.commerce.memberships, shown.commerce.isLoading]).toEqual([
    null,
    null,
    true,
  ]);
  price = 4000;
  turn('visible');
  await pass();
  expect([amount(), calls.length, shown.commerce.isLoading]).toEqual([4000, 2, false]);
});

it('a price still under way when the page is hidden is not used', async () => {
  delay = 1000;
  await loadPage();
  turn('hidden');
  await pass(2000);
  expect(amount()).toBeNull();
  // Asked meanwhile, it waits for the customer.
  await act(async () => void customerCommerceStore.refresh());
  expect(calls.length).toBe(1);
  price = 4000;
  turn('visible');
  await pass(2000);
  expect([amount(), calls.length]).toEqual([4000, 2]);
});

it('no answer on return: an error, and refresh() asks again', async () => {
  await loadPage();
  turn('hidden');
  sessionFails = true;
  turn('visible');
  await pass();
  expect([amount(), shown.commerce.isLoading, calls.length]).toEqual([null, false, 1]);
  expect(shown.commerce.error).toBe('Customer commerce request failed.');
  sessionFails = false;
  price = 4000;
  await act(async () => void customerCommerceStore.refresh());
  await pass();
  expect([amount(), shown.commerce.error, calls.length]).toEqual([4000, null, 2]);
});

for (const [who, change, props] of [
  ['a visitor', { status: 'anonymous' }, {}],
  ['the switch off', { status: 'authenticated', customer: { id: 'anna' } }, {}],
  ['a site with its own session', {}, { customerContextApi: PROXY }],
] as const)
  it(`${who}: nothing is dropped, and nothing more is read`, async () => {
    session = 'status' in change ? change : session;
    await loadPage(props);
    turn('hidden');
    expect(amount()).toBe(3800);
    turn('visible');
    await pass();
    expect([amount(), calls.length]).toEqual([3800, 1]);
  });
