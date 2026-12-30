// A page on the store's sign-in: CartRuntime and purchase panels with no
// site-supplied `session`, following the page's ONE shared session read. The
// real session store, cart store and cart adapter run against a fake store API
// on `fetch`; only the product and purchase-context reads are mocked.
import { act, createElement, Fragment, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cartStore } from '../cart/cart-store.js';
import { resetCartTokenSignOutForTests } from '../cart/cart-token-sign-out.js';
import { customerSessionStore } from '../storefront-api/customer-session-store.js';
import type { StorefrontProduct } from '../storefront-api/products.js';
import CartRuntime from './CartRuntime.js';
import { resetLegacySessionWarningForTests } from './legacy-session-warning.js';
import {
  PURCHASE_CONTEXT_DEADLINE_MS,
  type UsePurchasePanelOptions,
  usePurchasePanel,
} from './use-purchase-panel.js';

const mocks = vi.hoisted(() => ({
  fetchProduct: vi.fn(),
  fetchContext: vi.fn(),
}));

vi.mock('../analytics/tracker.js', () => ({ track: vi.fn() }));
vi.mock('../storefront-api/products.js', () => ({
  fetchStorefrontProductBySlug: mocks.fetchProduct,
}));
// The context read's answer may depend on whether it carried the store's
// cookies: `fetchContext` gets the credentials as its second argument.
vi.mock('../storefront-api/customer-context.js', () => ({
  createCustomerContextClient: (_config: unknown, options?: { credentials?: string }) => ({
    fetchPurchaseContext: (ids: string[]) =>
      mocks.fetchContext(ids, options?.credentials ?? 'include'),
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

const PAGE = 'https://www.example.com/wines/2023-cabernet';
const STORE = { baseUrl: 'https://store.example.com/api/public/v1', publishableKey: 'pk_test' };
const PROXY = { baseUrl: 'https://www.example.com/api/store', publishableKey: 'pk_test' };
const TOKEN_KEY = 'wine_turbo_public_cart_token';

const VARIATION = { id: 'var_1', sku: 'sku', price: 5000, isDefault: true, unitName: 'Bottle' };
const PRODUCT: StorefrontProduct = {
  id: 'prod',
  slug: 'wine',
  name: 'Wine',
  defaultVariation: VARIATION,
  variations: [VARIATION],
};
const PURCHASE_CONTEXT = {
  pricing: [],
  memberships: [{ id: 'm', clubId: 'c', clubName: 'Club', status: 'active' }],
  availability: [
    {
      productVariationId: 'var_1',
      permission: 'purchase',
      canAddToCart: true,
      canAddToWishlist: false,
      quantityLimit: null,
    },
  ],
};
const DENIED_CONTEXT = {
  pricing: [],
  memberships: [],
  availability: [
    {
      productVariationId: 'var_1',
      permission: 'unavailable',
      status: 'restricted',
      canAddToCart: false,
      canAddToWishlist: false,
      quantityLimit: null,
    },
  ],
};

const MEMBER_PRICED_CONTEXT = {
  ...PURCHASE_CONTEXT,
  pricing: [
    {
      variationId: 'var_1',
      retailPrice: 5000,
      customerPrice: 4000,
      savings: { amount: 1000, basisPoints: 2000 },
      appliedPromotions: [],
    },
  ],
};

const SIGNED_IN = { status: 'authenticated', customer: { id: 'cus_1', firstName: 'Ada' } };
const ANONYMOUS = { status: 'anonymous' };
// Another wine than the panel's, so the panel is not in its in-cart state.
const SAVED_CART = {
  id: 'draft_1',
  items: [{ id: 'item_1', productVariationId: 'var_other', name: 'Syrah', quantity: 2 }],
};
const SAVED_CART_WITH_ADD = {
  id: 'draft_1',
  items: [
    ...SAVED_CART.items,
    { id: 'item_2', productVariationId: 'var_1', name: 'Wine', quantity: 1 },
  ],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function gate() {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

// The fake store API.
const api = {
  session: SIGNED_IN as unknown,
  sessionStatus: 200,
  sessionGate: null as Promise<void> | null,
  firstCartReadGate: null as Promise<void> | null,
  cartReads: 0,
  calls: [] as { key: string; credentials?: RequestCredentials; cartToken: string | null }[],
  count(key: string) {
    return this.calls.filter((call) => call.key === key).length;
  },
};

const fetchStub = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const key = `${init.method ?? 'GET'} ${String(input).replace(STORE.baseUrl, '')}`;
  api.calls.push({
    key,
    credentials: init.credentials,
    cartToken: new Headers(init.headers).get('X-Cart-Token'),
  });
  switch (key) {
    case 'GET /auth/session':
      if (api.sessionGate) await api.sessionGate;
      return json(api.session, api.sessionStatus);
    case 'GET /carts/current':
      api.cartReads += 1;
      if (api.cartReads === 1 && api.firstCartReadGate) {
        await api.firstCartReadGate;
        return json(SAVED_CART);
      }
      return json(api.cartReads === 1 ? SAVED_CART : SAVED_CART_WITH_ADD);
    case 'POST /carts/current/items':
      return json({});
    case 'POST /auth/logout':
      return new Response(null, { status: 200 });
    default:
      throw new Error(`unexpected request: ${key}`);
  }
});

let root: Root | null = null;
const panels: Record<string, ReturnType<typeof usePurchasePanel>> = {};

function Panel({ id, ...options }: Partial<UsePurchasePanelOptions> & { id: string }) {
  panels[id] = usePurchasePanel({
    storefrontApi: STORE,
    slug: 'wine',
    cartSeed: { slug: 'wine', title: 'Wine' },
    ...options,
  });
  return null;
}

async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderPage(...children: ReactElement[]) {
  root = createRoot(document.createElement('div'));
  await act(async () => root?.render(createElement(Fragment, null, ...children)));
  await settle();
}

const runtime = (props: Record<string, unknown> = {}) =>
  createElement(CartRuntime, { key: 'runtime', storefrontApi: STORE, ...props });
const panel = (id: string, options: Partial<UsePurchasePanelOptions> = {}) =>
  createElement(Panel, { key: id, id, ...options });

beforeEach(() => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(PAGE);
  vi.stubGlobal('fetch', fetchStub);
  window.localStorage.clear();
  resetCartTokenSignOutForTests();
  resetLegacySessionWarningForTests();
  customerSessionStore.reset();
  // A fresh page: no cart displayed from the previous test.
  cartStore.configure({ initialCart: null });
  api.session = SIGNED_IN;
  api.sessionStatus = 200;
  api.sessionGate = null;
  api.firstCartReadGate = null;
  api.cartReads = 0;
  api.calls.length = 0;
  fetchStub.mockClear();
  mocks.fetchProduct.mockReset().mockResolvedValue(PRODUCT);
  mocks.fetchContext.mockReset().mockResolvedValue(PURCHASE_CONTEXT);
  for (const id of Object.keys(panels)) delete panels[id];
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('one session read per page load, shared', () => {
  it('two purchase panels cause one session request', async () => {
    await renderPage(runtime(), panel('a'), panel('b', { lens: 'allocation' }));

    expect(api.count('GET /auth/session')).toBe(1);
    expect(panels.a.isAuthenticated).toBe(true);
    expect(panels.b.isAuthenticated).toBe(true);
  });
});

describe('a retail panel with no site-supplied session follows the shared read', () => {
  it('shows the buy button to a signed-in customer who holds purchase access', async () => {
    await renderPage(runtime(), panel('a'));

    // Signed in by the shared read (a retail panel on 0.7.1's path never is).
    expect(panels.a.isAuthenticated).toBe(true);
    expect(panels.a.view.state).toBe('purchasable');
    expect(panels.a.addDisabled).toBe(false);
    expect(panels.a.view.signInCta).toBeUndefined();
  });

  it('shows the sign-in prompt to an anonymous visitor: the store’s sign-in, back to this page', async () => {
    api.session = ANONYMOUS;
    mocks.fetchContext.mockResolvedValue(DENIED_CONTEXT);
    await renderPage(runtime(), panel('a'));

    expect(panels.a.view.state).toBe('members-only');
    expect(panels.a.addDisabled).toBe(true);
    const href = new URL(panels.a.view.signInCta?.href ?? 'about:blank');
    expect(`${href.origin}${href.pathname}`).toBe(`${STORE.baseUrl}/auth/login`);
    expect(href.searchParams.get('return_to')).toBe(PAGE);
    expect(href.searchParams.get('key')).toBe('pk_test');
  });

  it('keeps the buy button pending and reads nothing visitor-scoped until the read ends', async () => {
    const session = gate();
    api.sessionGate = session.promise;
    await renderPage(runtime(), panel('a'));

    expect(panels.a.isProductPending).toBe(false);
    expect(mocks.fetchContext).not.toHaveBeenCalled();
    expect(panels.a.addDisabled).toBe(true);

    session.open();
    await settle();

    expect(mocks.fetchContext).toHaveBeenCalledTimes(1);
    expect(panels.a.addDisabled).toBe(false);
  });
});

describe('a failed session read is unknown', () => {
  it('renders as signed out and changes nothing in storage', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    window.localStorage.setItem(TOKEN_KEY, 'cart-token');
    api.session = { message: 'boom' };
    api.sessionStatus = 500;
    mocks.fetchContext.mockResolvedValue(DENIED_CONTEXT);
    await renderPage(runtime(), panel('a'), panel('b', { lens: 'allocation' }));

    expect(customerSessionStore.getSnapshot().status).toBe('unknown');
    expect(panels.a.isAuthenticated).toBe(false);
    expect(panels.a.view.state).toBe('members-only');
    expect(panels.a.view.signInCta).toBeDefined();
    expect(panels.b.view.state).toBe('members-only');
    expect(window.localStorage.getItem(TOKEN_KEY)).toBe('cart-token');
    expect(cartStore.getSnapshot().cart?.itemCount).toBe(2);
  });

  it('asks for the purchase context without cookies, so no member data can show', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    api.session = { message: 'boom' };
    api.sessionStatus = 500;
    // The store's cookies still work: a credentialed read answers for the member.
    mocks.fetchContext.mockImplementation(async (_ids: string[], credentials: string) =>
      credentials === 'omit' ? DENIED_CONTEXT : MEMBER_PRICED_CONTEXT,
    );
    await renderPage(runtime(), panel('a'));

    expect(mocks.fetchContext).toHaveBeenCalledWith(['var_1'], 'omit');
    expect(panels.a.view.memberBadge).toBeUndefined();
    expect(JSON.stringify(panels.a.view)).not.toContain('You save');
    expect(panels.a.view.state).toBe('members-only');
  });

  it('a signed-in customer’s read carries the cookies', async () => {
    mocks.fetchContext.mockImplementation(async (_ids: string[], credentials: string) =>
      credentials === 'omit' ? DENIED_CONTEXT : MEMBER_PRICED_CONTEXT,
    );
    await renderPage(runtime(), panel('a'));

    expect(mocks.fetchContext).toHaveBeenCalledWith(['var_1'], 'include');
    expect(panels.a.view.memberBadge).toBe('SIGNED IN · CLUB');
  });
});

describe('a sign-out on this page', () => {
  it('publishes anonymous; the drawer and the panel hold nothing of the customer, and no contract violation is logged', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    mocks.fetchContext.mockResolvedValue(MEMBER_PRICED_CONTEXT);
    await renderPage(runtime(), panel('a'));
    expect(panels.a.view.state).toBe('purchasable');
    expect(JSON.stringify(panels.a.view)).toContain('$40');
    expect(cartStore.getSnapshot().cart?.itemCount).toBe(2);

    await act(async () => {
      await customerSessionStore.signOut();
    });
    await settle();

    expect(customerSessionStore.getSnapshot().status).toBe('anonymous');
    expect(reload).toHaveBeenCalledTimes(1);
    // Without the reload, which does nothing here.
    expect(cartStore.getSnapshot().cart?.lines).toEqual([]);
    expect(panels.a.isAuthenticated).toBe(false);
    expect(panels.a.view.memberBadge).toBeUndefined();
    expect(JSON.stringify(panels.a.view)).toContain('$50');
    expect(JSON.stringify(panels.a.view)).not.toContain('$40');
    expect(error).not.toHaveBeenCalled();
  });

  it('a purchase-context answer still in flight when it succeeds is discarded, in a document that stays', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The navigation does nothing (the target answered 204): the document stays.
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    let answer: (context: unknown) => void = () => undefined;
    mocks.fetchContext.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await renderPage(runtime(), panel('a'));
    expect(mocks.fetchContext).toHaveBeenCalledWith(['var_1'], 'include');
    const before = JSON.stringify(panels.a.view);
    const addDisabledBefore = panels.a.addDisabled;

    await act(async () => {
      await customerSessionStore.signOut({ redirectTo: '/goodbye' });
    });
    expect(assign).toHaveBeenCalledTimes(1);
    // The credentialed read answers for the member after the sign-out.
    await act(async () => {
      answer(MEMBER_PRICED_CONTEXT);
    });
    await settle();

    expect(JSON.stringify(panels.a.view)).toBe(before);
    expect(panels.a.view.memberBadge).toBeUndefined();
    expect(before).not.toContain('You save');
    expect(panels.a.addDisabled).toBe(addDisabledBefore);
    expect(error).not.toHaveBeenCalled();
  });

  it('a signed-in panel that gets its product after the sign-out shows nothing new, even at its deadline', async () => {
    // The answer the store would give a credentialed read, and none at all
    // (which leaves only the deadline to settle the read).
    for (const context of ['member data', 'no answer'] as const) {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      resetCartTokenSignOutForTests();
      customerSessionStore.reset();
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
      let release: (product: StorefrontProduct) => void = () => undefined;
      mocks.fetchProduct.mockImplementation(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      mocks.fetchContext.mockImplementation(() =>
        context === 'member data'
          ? Promise.resolve(MEMBER_PRICED_CONTEXT)
          : new Promise(() => undefined),
      );
      await renderPage(runtime(), panel('a'));
      expect(panels.a.isAuthenticated, context).toBe(true);
      expect(panels.a.isProductPending, context).toBe(true);

      await act(async () => {
        await customerSessionStore.signOut({ redirectTo: '/goodbye' });
      });
      await act(async () => {
        release(PRODUCT);
      });
      await settle();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PURCHASE_CONTEXT_DEADLINE_MS + 1);
      });
      await settle();

      // Signed out; the buy button never opened and no member data showed.
      expect(panels.a.isAuthenticated, context).toBe(false);
      expect(panels.a.addDisabled, context).toBe(true);
      expect(panels.a.view.memberBadge, context).toBeUndefined();
      expect(JSON.stringify(panels.a.view), context).not.toContain('You save');
      expect(error, context).not.toHaveBeenCalled();

      act(() => root?.unmount());
      root = null;
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it('the first cart read, in flight at the sign-out, never shows the signed-out shopper’s cart', async () => {
    vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    window.localStorage.setItem(TOKEN_KEY, 'members-cart-token');
    const firstRead = gate();
    api.firstCartReadGate = firstRead.promise;
    await renderPage(runtime(), panel('a'));
    expect(api.count('GET /carts/current')).toBe(1);
    expect(cartStore.getSnapshot().cart).toBeNull();

    await act(async () => {
      await customerSessionStore.signOut({ redirectTo: '/goodbye' });
    });
    firstRead.open();
    await settle();

    expect(cartStore.getSnapshot().cart?.lines).toEqual([]);
    expect(api.count('GET /carts/current')).toBe(1);
  });

  it('a 0.7.x retail panel’s purchase-context answer, in flight at the sign-out, is not applied', async () => {
    vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    let answer: (context: unknown) => void = () => undefined;
    mocks.fetchContext.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await renderPage(
      runtime({ customerContextApi: PROXY }),
      panel('a', { customerContextApi: PROXY }),
    );
    expect(mocks.fetchContext).toHaveBeenCalledTimes(1);
    const before = JSON.stringify(panels.a.view);

    customerSessionStore.configure({ storefrontApi: STORE });
    await act(async () => {
      await customerSessionStore.signOut({ redirectTo: '/goodbye' });
    });
    await act(async () => {
      answer(MEMBER_PRICED_CONTEXT);
    });
    await settle();

    expect(JSON.stringify(panels.a.view)).toBe(before);
  });

  it('a 0.7.x allocation panel’s own session read, in flight at the sign-out, is not applied', async () => {
    vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const session = gate();
    api.sessionGate = session.promise;
    await renderPage(
      runtime({ customerContextApi: PROXY }),
      panel('a', { lens: 'allocation', customerContextApi: PROXY }),
    );
    expect(api.count('GET /auth/session')).toBe(1);

    // The page's account link signs out.
    customerSessionStore.configure({ storefrontApi: STORE });
    await act(async () => {
      await customerSessionStore.signOut({ redirectTo: '/goodbye' });
    });
    session.open();
    await settle();

    expect(panels.a.isAuthenticated).toBe(false);
    expect(mocks.fetchContext).not.toHaveBeenCalled();
  });

  it('a 0.7.x allocation panel whose product lands after the sign-out sends no session read and logs nothing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    let release: (product: StorefrontProduct) => void = () => undefined;
    mocks.fetchProduct.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await renderPage(
      runtime({ customerContextApi: PROXY }),
      panel('a', { lens: 'allocation', customerContextApi: PROXY }),
    );
    customerSessionStore.configure({ storefrontApi: STORE });
    await act(async () => {
      await customerSessionStore.signOut({ redirectTo: '/goodbye' });
    });
    const sessionReads = api.count('GET /auth/session');

    await act(async () => {
      release(PRODUCT);
    });
    await settle();

    expect(api.count('GET /auth/session')).toBe(sessionReads);
    expect(panels.a.isAuthenticated).toBe(false);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('cart requests carry the store’s sign-in and never wait for it', () => {
  it('sends the cart read with credentials: include while the session read is still pending', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'cart-token');
    const session = gate();
    api.sessionGate = session.promise;
    await renderPage(runtime(), panel('a'));

    expect(customerSessionStore.getSnapshot().status).toBe('pending');
    const read = api.calls.find((call) => call.key === 'GET /carts/current');
    expect(read).toMatchObject({ credentials: 'include', cartToken: 'cart-token' });
    expect(cartStore.getSnapshot().cart?.itemCount).toBe(2);

    session.open();
    await settle();
  });
});

describe('a site passing 0.7.2’s props keeps 0.7.2’s behaviour', () => {
  it('CartRuntime with customerContextApi reads no store session and sends cart requests without cookies', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'cart-token');
    await renderPage(runtime({ customerContextApi: PROXY }));

    expect(api.count('GET /auth/session')).toBe(0);
    expect(api.calls.find((call) => call.key === 'GET /carts/current')?.credentials).toBe('omit');
  });

  it('panels given a site session or customerContextApi never read the store session', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderPage(
      runtime({ customerContextApi: PROXY }),
      panel('a', { session: { status: 'anonymous' }, customerContextApi: PROXY }),
      panel('c', { customerContextApi: PROXY }),
    );

    expect(api.count('GET /auth/session')).toBe(0);
    expect(panels.a.view.signInCta).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('a session-only panel: the cart, without customerContextApi, sends cookies, and the page is warned once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    window.localStorage.setItem(TOKEN_KEY, 'cart-token');
    await renderPage(
      runtime(),
      panel('b', { session: { status: 'authenticated' } }),
      panel('d', { session: { status: 'authenticated' } }),
    );

    // The runtime cannot see a panel's props: `customerContextApi` on
    // CartRuntime is the only 0.7.x switch for the cart.
    expect(api.calls.find((call) => call.key === 'GET /carts/current')?.credentials).toBe(
      'include',
    );
    expect(api.count('GET /auth/session')).toBe(0);
    expect(panels.b.isAuthenticated).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('customerContextApi');
  });

  it('an add during a slow first cart read is applied and written at once, as on main', async () => {
    window.localStorage.setItem(TOKEN_KEY, 'cart-token');
    const firstRead = gate();
    api.firstCartReadGate = firstRead.promise;
    await renderPage(runtime({ customerContextApi: PROXY }));
    expect(api.count('GET /carts/current')).toBe(1);
    expect(cartStore.getSnapshot().isLoading).toBe(true);

    await act(async () => {
      await cartStore.addItem({
        productId: 'prod',
        purchaseOptionId: 'var_1',
        display: { title: 'Wine', unitPrice: 5000 },
      });
    });

    // Shown at once, without waiting for the read.
    expect(cartStore.getSnapshot().cart?.lines.map((line) => line.purchaseOptionId)).toEqual([
      'var_1',
    ]);
    // Written after the usual debounce while the first read is still held,
    // against the saved token, without cookies.
    await vi.waitFor(
      () =>
        expect(api.calls.find((call) => call.key === 'POST /carts/current/items')).toMatchObject({
          credentials: 'omit',
          cartToken: 'cart-token',
        }),
      { timeout: 2000 },
    );

    firstRead.open();
    await settle();

    // The held first read predates the add, so the cart is read once more: what
    // was in it before shows beside the new line.
    expect(cartStore.getSnapshot().cart?.lines.map((line) => line.purchaseOptionId)).toEqual([
      'var_1',
      'var_other',
    ]);
    expect(api.count('GET /auth/session')).toBe(0);
  });
});
