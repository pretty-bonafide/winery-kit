import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartSnapshot } from '../cart/cart-types.js';
import { useAddToCart } from './use-add-to-cart.js';
import { useCartSidebar } from './use-cart-sidebar.js';
import { usePurchaseAction } from './use-purchase-action.js';
import { usePurchasePanel } from './use-purchase-panel.js';

// The hooks emit through the tracker; the cart store is a fixed snapshot so
// the hooks render without an adapter.
const mocks = vi.hoisted(() => {
  const cart: CartSnapshot = {
    id: 'cart-1',
    currency: 'USD',
    itemCount: 3,
    subtotal: 13500,
    checkoutUrl: '',
    lines: [],
    updatedAt: '2026-11-07T00:00:00.000Z',
  };
  const snapshot = {
    cart,
    error: null,
    isConfigured: true,
    isLoading: false,
    isMutating: false,
    isSidebarOpen: true,
    lineSync: {},
    persistedItemCount: null,
  };
  return {
    track: vi.fn(),
    fetchProduct: vi.fn(),
    cartStore: {
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      getServerSnapshot: () => snapshot,
      refresh: vi.fn(),
      addItem: vi.fn(),
      checkout: vi.fn(),
      openSidebar: vi.fn(),
      closeSidebar: vi.fn(),
      updateItem: vi.fn(),
      removeItem: vi.fn(),
    },
  };
});

vi.mock('../analytics/tracker.js', () => ({ track: mocks.track }));
vi.mock('../cart/cart-store.js', () => ({ cartStore: mocks.cartStore }));
vi.mock('../storefront-api/products.js', () => ({
  fetchStorefrontProductBySlug: mocks.fetchProduct,
}));
vi.mock('../storefront-api/customer-context.js', () => ({
  createCustomerContextClient: () => ({ fetchPurchaseContext: () => Promise.resolve(null) }),
}));
// A panel with no site session reads the page's shared session; answer it here
// so no test reaches the network.
vi.mock('../storefront-api/auth.js', () => ({
  createStorefrontAuthClient: () => ({
    getSession: () => Promise.resolve({ status: 'anonymous' }),
    createLoginUrl: (returnTo: string) =>
      `https://api.example.com/auth/login?return_to=${encodeURIComponent(returnTo)}`,
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A controllable IntersectionObserver: tests decide when the panel is on screen.
const observers: FakeIntersectionObserver[] = [];

class FakeIntersectionObserver {
  readonly targets = new Set<Element>();
  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    observers.push(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
  }
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
  fire(isIntersecting: boolean) {
    const entries = [...this.targets].map(
      (target) => ({ target, isIntersecting }) as IntersectionObserverEntry,
    );
    if (entries.length > 0) this.callback(entries, this as unknown as IntersectionObserver);
  }
}

vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);

/** Attaches the panel (or card) to an element, then reports it on screen or not. */
function scrollPanel(panel: { viewRef: (node: Element | null) => void }, onScreen: boolean) {
  act(() => panel.viewRef(document.createElement('section')));
  act(() => {
    for (const observer of observers) observer.fire(onScreen);
  });
}

let root: Root | null = null;

function renderHook<T>(hook: () => T): { current: T; rerender: () => void } {
  const result = {} as { current: T; rerender: () => void };
  function Probe() {
    result.current = hook();
    return null;
  }
  root = createRoot(document.createElement('div'));
  result.rerender = () => act(() => root?.render(createElement(Probe)));
  result.rerender();
  return result;
}

beforeEach(() => {
  observers.length = 0;
  mocks.track.mockReset();
  mocks.cartStore.addItem.mockReset();
  mocks.cartStore.checkout.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

const INPUT = {
  productId: 'cab-2022',
  purchaseOptionId: 'var-750',
  quantity: 2,
  display: { title: 'Cabernet 2022', unitPrice: 4500 },
};

describe('useAddToCart', () => {
  it('emits product_added_to_cart after a successful add', async () => {
    mocks.cartStore.addItem.mockResolvedValue({});
    const hook = renderHook(() => useAddToCart());

    await act(() => hook.current.addToCart(INPUT));

    expect(mocks.track).toHaveBeenCalledExactlyOnceWith({
      type: 'product_added_to_cart',
      productSlug: 'cab-2022',
      productName: 'Cabernet 2022',
      priceCents: 4500,
      quantity: 2,
    });
  });

  it('defaults the reported quantity to the one added', async () => {
    mocks.cartStore.addItem.mockResolvedValue({});
    const hook = renderHook(() => useAddToCart());

    await act(() => hook.current.addToCart({ productId: 'cab-2022' }));

    expect(mocks.cartStore.addItem).toHaveBeenCalledWith({ productId: 'cab-2022', quantity: 1 });
    expect(mocks.track).toHaveBeenCalledWith(expect.objectContaining({ quantity: 1 }));
  });

  it('emits nothing when the add fails', async () => {
    mocks.cartStore.addItem.mockRejectedValue(new Error('item_unavailable'));
    const hook = renderHook(() => useAddToCart());

    await act(() => hook.current.addToCart(INPUT));

    expect(hook.current.status).toBe('error');
    expect(mocks.track).not.toHaveBeenCalled();
  });
});

describe('useCartSidebar', () => {
  it('emits checkout_started with the cart count and subtotal, then checks out', async () => {
    mocks.cartStore.checkout.mockResolvedValue(undefined);
    const hook = renderHook(() => useCartSidebar());

    await act(() => hook.current.checkout());

    expect(mocks.track).toHaveBeenCalledExactlyOnceWith({
      type: 'checkout_started',
      cartItemCount: 3,
      cartSubtotalCents: 13500,
    });
    expect(mocks.cartStore.checkout).toHaveBeenCalledTimes(1);
  });
});

describe('usePurchasePanel', () => {
  it('emits one product_viewed once the resolved (mock) panel scrolls into view', () => {
    const hook = renderHook(() =>
      usePurchasePanel({
        cartSeed: { slug: 'cab-2022', title: 'Cabernet 2022', fallbackUnitPriceCents: 4500 },
      }),
    );
    act(() => hook.current.selectFormat('cab-2022'));
    expect(hook.current.isProductPending).toBe(false);
    expect(mocks.track).not.toHaveBeenCalled();

    scrollPanel(hook.current, true);

    expect(mocks.track).toHaveBeenCalledExactlyOnceWith({
      type: 'product_viewed',
      surface: 'page',
      productSlug: 'cab-2022',
      productName: 'Cabernet 2022',
      priceCents: 4500,
    });
  });

  it('emits product_viewed with the live slug and price once the storefront read resolves', async () => {
    mocks.fetchProduct.mockResolvedValue({
      id: 'p1',
      slug: 'cabernet-sauvignon-2022',
      name: 'Cabernet Sauvignon',
      defaultVariation: { id: 'var-750', price: 5200 },
      variations: [{ id: 'var-750', price: 5200 }],
    });
    const hook = renderHook(() =>
      usePurchasePanel({
        storefrontApi: { baseUrl: 'https://api.example.com', publishableKey: 'pk_test' },
        slug: 'cabernet-sauvignon-2022',
        cartSeed: { slug: 'cabernet-sauvignon-2022', title: 'Cabernet 2022' },
      }),
    );
    // Seen before the product lands: the view waits for the read.
    scrollPanel(hook.current, true);
    expect(mocks.track).not.toHaveBeenCalled();

    await act(async () => {});

    expect(mocks.track).toHaveBeenCalledExactlyOnceWith({
      type: 'product_viewed',
      surface: 'page',
      productSlug: 'cabernet-sauvignon-2022',
      productName: 'Cabernet 2022',
      priceCents: 5200,
    });
  });

  it('emits nothing without a product slug to report', () => {
    const hook = renderHook(() => usePurchasePanel({ cartSeed: { title: 'Cabernet 2022' } }));
    scrollPanel(hook.current, true);
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('emits nothing for a resolved panel that never comes on screen', () => {
    const hook = renderHook(() =>
      usePurchasePanel({ cartSeed: { slug: 'cab-2022', title: 'Cabernet 2022' } }),
    );
    scrollPanel(hook.current, false);
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('emits nothing when the site never attaches viewRef', () => {
    renderHook(() => usePurchasePanel({ cartSeed: { slug: 'cab-2022', title: 'Cabernet 2022' } }));
    expect(observers).toHaveLength(0);
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('reports a view once, even when the panel scrolls in again', () => {
    const hook = renderHook(() =>
      usePurchasePanel({ cartSeed: { slug: 'cab-2022', title: 'Cabernet 2022' } }),
    );
    scrollPanel(hook.current, true);
    scrollPanel(hook.current, true);
    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(observers[0]?.options?.threshold).toBe(0.5);
  });
});

describe('usePurchaseAction', () => {
  const CARD_VIEW = {
    type: 'product_viewed',
    surface: 'card',
    productSlug: 'cab-2022',
    productName: 'Cabernet 2022',
    priceCents: 4500,
  };

  it('emits one product_viewed with surface card once the card scrolls into view', () => {
    const hook = renderHook(() => usePurchaseAction({ input: INPUT }));
    expect(mocks.track).not.toHaveBeenCalled();

    scrollPanel(hook.current, true);

    expect(mocks.track).toHaveBeenCalledExactlyOnceWith(CARD_VIEW);
    expect(observers[0]?.options?.threshold).toBe(0.5);
  });

  it('waits for the input to resolve before reporting a card seen earlier', () => {
    let input: typeof INPUT | null = null;
    const hook = renderHook(() => usePurchaseAction({ input }));
    scrollPanel(hook.current, true);
    expect(mocks.track).not.toHaveBeenCalled();

    input = INPUT;
    hook.rerender();

    expect(mocks.track).toHaveBeenCalledExactlyOnceWith(CARD_VIEW);
  });

  it('emits nothing for a card that never comes on screen', () => {
    const hook = renderHook(() => usePurchaseAction({ input: INPUT }));
    scrollPanel(hook.current, false);
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('emits nothing when the card never attaches viewRef', () => {
    renderHook(() => usePurchaseAction({ input: INPUT }));
    expect(observers).toHaveLength(0);
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('reports a view once per mount, across scrolls and new inputs', () => {
    let input = INPUT;
    const hook = renderHook(() => usePurchaseAction({ input }));
    scrollPanel(hook.current, true);
    scrollPanel(hook.current, true);
    input = { ...INPUT, display: { title: 'Cabernet 2022', unitPrice: 5200 } };
    hook.rerender();
    expect(mocks.track).toHaveBeenCalledTimes(1);
  });
});

describe('usePurchaseAction with no input', () => {
  it("reports the card's viewed product (a gift card linking to its page)", () => {
    const hook = renderHook(() =>
      usePurchaseAction({
        input: null,
        viewedProduct: { productSlug: 'gift-card', productName: 'Gift Card' },
      }),
    );
    scrollPanel(hook.current, true);
    expect(mocks.track).toHaveBeenCalledExactlyOnceWith({
      type: 'product_viewed',
      surface: 'card',
      productSlug: 'gift-card',
      productName: 'Gift Card',
      priceCents: undefined,
    });
  });
});

describe('usePurchasePanel on a configured bundle', () => {
  it('still reports its view, at the base price', async () => {
    mocks.fetchProduct.mockResolvedValue({
      id: 'p1',
      slug: '2026-holiday-pack',
      name: '2026 Holiday Pack',
      defaultVariation: { id: 'var-pack', price: 13500 },
      variations: [{ id: 'var-pack', price: 13500 }],
      purchase: { kind: 'configured-bundle', basePriceCents: 13500, choiceGroups: [] },
    });
    const hook = renderHook(() =>
      usePurchasePanel({
        storefrontApi: { baseUrl: 'https://api.example.com', publishableKey: 'pk_test' },
        slug: '2026-holiday-pack',
        cartSeed: { slug: '2026-holiday-pack', title: 'Pick a Pair' },
      }),
    );
    await act(async () => {});
    scrollPanel(hook.current, true);
    expect(mocks.track).toHaveBeenCalledExactlyOnceWith({
      type: 'product_viewed',
      surface: 'page',
      productSlug: '2026-holiday-pack',
      // The name its add reports: the store's, not the CMS title.
      productName: '2026 Holiday Pack',
      priceCents: 13500,
    });
  });
});
