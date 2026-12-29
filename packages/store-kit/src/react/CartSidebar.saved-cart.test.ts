// The line about items in the customer's own cart on the store: the connected
// drawer, the shared session and the real cart adapter, against a fake store.
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cartStore } from '../cart/cart-store.js';
import { resetCartTokenSignOutForTests } from '../cart/cart-token-sign-out.js';
import {
  createStorefrontApiCartAdapter,
  DEFAULT_CART_TOKEN_STORAGE_KEY,
} from '../cart/storefront-api-cart-adapter.js';
import { customerSessionStore } from '../storefront-api/customer-session-store.js';
import { markPageSignedOut } from '../storefront-api/page-sign-out.js';
import { CartSidebar, type CartSidebarProps } from './CartSidebar.js';
import { exampleCartSidebarThemes } from './cart-sidebar-example-themes.js';
import { useCartStore } from './use-cart-store.js';
import { useCustomerSession } from './use-customer-session.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STORE = { baseUrl: 'https://store.example.com/api/public/v1', publishableKey: 'pk_test' };
const ADA = { status: 'authenticated', customer: { id: 'cus_ada' } };
const BEA = { status: 'authenticated', customer: { id: 'cus_bea' } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const items = (itemCount: number) => async () => json({ itemCount });

let root: Root | undefined;
let savedReads: { url: string; init: RequestInit }[];
let answer: () => Promise<Response>;

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const open = async () => {
  act(() => cartStore.openSidebar());
  await settle();
};
const close = () => act(() => cartStore.closeSidebar());
const line = () => document.querySelector('.pgc-saved')?.textContent || null;

/** Each draw of the page: whose it is, its cart token and the line on it. */
let draws: [string | undefined, string | null, string | null][];
function Draws() {
  const customerId = useCustomerSession().customer?.id;
  useCartStore();
  useLayoutEffect(() => {
    draws.push([customerId, localStorage.getItem(DEFAULT_CART_TOKEN_STORAGE_KEY), line()]);
  });
  return null;
}

/** An answer that waits until it is given. */
function held() {
  let give: (response: Response) => void = () => undefined;
  const promise = new Promise<Response>((resolve) => {
    give = resolve;
  });
  return { answer: () => promise, give: (count: number) => give(json({ itemCount: count })) };
}

async function signIn(session: unknown) {
  act(() => {
    customerSessionStore.reset();
    customerSessionStore.configure({ storefrontApi: STORE, fetcher: async () => json(session) });
  });
  await settle();
}

async function page(session: unknown, props: Partial<CartSidebarProps> = {}) {
  await signIn(session);
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root?.render([
      createElement(CartSidebar, {
        key: 'cart',
        theme: exampleCartSidebarThemes.noir,
        ...props,
      }),
      createElement(Draws, { key: 'draws' }),
    ]),
  );
}

beforeEach(() => {
  resetCartTokenSignOutForTests();
  localStorage.clear();
  savedReads = [];
  draws = [];
  answer = items(2);
  openStore(STORE.baseUrl);
});

/** The page's cart, on the fake store at `baseUrl`. */
function openStore(baseUrl: string) {
  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.endsWith('/carts/saved')) {
      savedReads.push({ url, init });
      return answer();
    }
    return json({ error: 'not_found' }, 404);
  }) as typeof fetch;
  cartStore.configure({
    adapter: createStorefrontApiCartAdapter({ ...STORE, baseUrl, fetcher }),
    initialCart: null,
  });
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  cartStore.closeSidebar();
  customerSessionStore.reset();
  resetCartTokenSignOutForTests();
  document.body.innerHTML = '';
});

describe('CartSidebar: items in the customer’s own cart on the store', () => {
  it('says how many and links to the store’s cart; asks only once the drawer opens', async () => {
    localStorage.setItem(DEFAULT_CART_TOKEN_STORAGE_KEY, 'cart-a');
    await page(ADA);
    expect(savedReads).toHaveLength(0);

    act(() => cartStore.openSidebar());
    const headers = new Headers(savedReads[0]?.init.headers);
    expect(headers.get('X-Cart-Token')).toBe('cart-a');
    expect(headers.get('X-Publishable-Key')).toBe('pk_test');
    expect(savedReads[0]?.init.credentials).toBe('include');
    await settle();

    expect(line()).toBe('You have 2 items saved in a separate cart.View saved cart');
    const link = document.querySelector<HTMLAnchorElement>('.pgc-saved a');
    expect(link?.href).toBe('https://store.example.com/cart');
    expect(link?.target).toBe('');
  });

  it('says "1 item" for one', async () => {
    answer = items(1);
    await page(ADA);
    await open();
    expect(line()).toBe('You have 1 item saved in a separate cart.View saved cart');
  });

  it('takes the site’s words', async () => {
    await page(ADA, { savedCartMessage: (count) => `${count} waiting.`, savedCartLabel: 'Look' });
    await open();
    expect(line()).toBe('2 waiting.Look');
  });

  it.each<[string, () => Promise<Response>]>([
    ['a count of 0', items(0)],
    ['a failed read', () => Promise.reject(new TypeError('offline'))],
    ['an older store (404)', async () => json({ error: 'not_found' }, 404)],
    ['a 503', async () => json({ error: 'storefront_unavailable' }, 503)],
    ['an answer without a count', async () => json({})],
  ])('shows nothing for %s, and the cart works as always', async (_case, given) => {
    answer = given;
    await page(ADA);
    await open();
    expect(savedReads).toHaveLength(1);
    expect(line()).toBeNull();
    expect(document.querySelector('.pgc-empty-title')?.textContent).toBe('Your cart is empty.');
    expect(cartStore.getSnapshot().error).toBeNull();
  });

  it('asks nothing for a visitor', async () => {
    await page({ status: 'anonymous' });
    await open();
    expect(savedReads).toHaveLength(0);
    expect(line()).toBeNull();
  });

  it('asks again at each opening, and shows no old number meanwhile', async () => {
    await page(ADA);
    await open();
    close();
    const second = held();
    answer = second.answer;
    await open();
    expect(savedReads).toHaveLength(2);
    expect(line()).toBeNull();

    second.give(3);
    await settle();
    expect(line()).toContain('3 items');
  });

  it('drops the number at a sign-out', async () => {
    await page(ADA);
    await open();
    act(() => markPageSignedOut());
    expect(line()).toBeNull();
  });

  it('drops an answer that lands after a sign-out', async () => {
    const late = held();
    answer = late.answer;
    await page(ADA);
    await open();
    act(() => markPageSignedOut());
    late.give(2);
    await settle();
    expect(line()).toBeNull();
    expect(savedReads).toHaveLength(1);
  });

  it('a second customer never sees the first one’s number', async () => {
    const first = held();
    answer = first.answer;
    await page(ADA);
    await open();

    const second = held();
    answer = second.answer;
    await signIn(BEA);
    expect(savedReads).toHaveLength(2);
    first.give(2);
    await settle();
    expect(line()).toBeNull();

    second.give(5);
    await settle();
    expect(line()).toContain('5 items');
  });

  it('another cart token drops the number and asks with the new token', async () => {
    await page(ADA);
    await open();
    expect(line()).toContain('2 items');

    const next = held();
    answer = next.answer;
    localStorage.setItem(DEFAULT_CART_TOKEN_STORAGE_KEY, 'cart-b');
    // The cart store tells of every change it makes; this stands for an add.
    await act(() => cartStore.refresh());
    act(() => cartStore.openSidebar());
    expect(line()).toBeNull();
    expect(new Headers(savedReads[1]?.init.headers).get('X-Cart-Token')).toBe('cart-b');

    next.give(0);
    await settle();
    expect(line()).toBeNull();
  });

  it('is never drawn, not even once, for another customer or cart token', async () => {
    await page(ADA);
    await open();
    expect(line()).toContain('2 items');
    draws = [];
    await signIn(BEA);
    // The first draw after Ada, while the session is read, has no number.
    expect(draws[0]).toEqual([undefined, null, null]);

    expect(line()).toContain('2 items');
    draws = [];
    answer = items(0);
    localStorage.setItem(DEFAULT_CART_TOKEN_STORAGE_KEY, 'cart-b');
    act(() => cartStore.openSidebar());
    expect(draws[0]).toEqual(['cus_bea', 'cart-b', null]);
  });

  it.each([
    ['/api/public/v1/', () => `${window.location.origin}/cart`],
    [
      '//store.example.com/api/public/v1',
      () => `${window.location.protocol}//store.example.com/cart`,
    ],
  ])('links to the store’s cart with the API address %s', async (baseUrl, expected) => {
    openStore(baseUrl);
    await page(ADA);
    await open();
    expect(document.querySelector<HTMLAnchorElement>('.pgc-saved a')?.href).toBe(expected());
  });

  it('resolves a relative API address against the page’s <base>, as fetch does', async () => {
    const base = document.createElement('base');
    base.href = 'https://store.example.com/shop/';
    document.head.append(base);
    openStore('/api/public/v1');
    await page(ADA);
    await open();
    const href = document.querySelector<HTMLAnchorElement>('.pgc-saved a')?.href;
    base.remove();
    expect(href).toBe('https://store.example.com/cart');
  });

  it('is announced in a hidden status region there from the opening; the focus stays', async () => {
    const late = held();
    answer = late.answer;
    await page(ADA);
    act(() => cartStore.openSidebar());
    const status = document.querySelector('[role="status"]');
    const focused = document.activeElement;
    expect(status?.textContent).toBe('');
    expect(status?.closest('.pgc-body')).toBeNull();
    expect(focused?.getAttribute('aria-label')).toBe('Close cart');

    await settle();
    late.give(2);
    await settle();
    expect(document.querySelector('[role="status"]')).toBe(status);
    expect(status?.textContent).toBe('You have 2 items saved in a separate cart.');
    expect(document.activeElement).toBe(focused);
  });

  it('keeps the empty drawer’s markup that sites style', async () => {
    await page(ADA, { browseHref: '/wines' });
    await open();
    expect(line()).toContain('2 items');
    expect(document.querySelector('.pgc-body > .pgc-empty > .pgc-saved')).not.toBeNull();
    expect(document.querySelector('.pgc-empty-title + .pgc-empty-link')).not.toBeNull();
    expect(document.querySelector('.pgc-body')?.className).toBe('pgc-body');
  });
});
