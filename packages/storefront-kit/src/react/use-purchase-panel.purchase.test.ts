import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CartSnapshot } from '../cart/cart-types.js';
import type { StorefrontProduct } from '../storefront-api/products.js';
import { usePurchasePanel } from './use-purchase-panel.js';

// A panel says how its product is added, so a page can branch on it. The cart is
// a fixed snapshot and the product read a mock.
const mocks = vi.hoisted(() => {
  const cart: CartSnapshot = {
    id: 'cart-1',
    currency: 'USD',
    itemCount: 0,
    subtotal: 0,
    checkoutUrl: '',
    lines: [],
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  const snapshot = {
    cart,
    error: null,
    isConfigured: true,
    isLoading: false,
    isMutating: false,
    isSidebarOpen: false,
    lineSync: {},
    persistedItemCount: null,
  };
  return {
    fetchProduct: vi.fn(),
    cartStore: {
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      getServerSnapshot: () => snapshot,
      addItem: vi.fn(),
      openSidebar: vi.fn(),
      updateItem: vi.fn(),
    },
  };
});

vi.mock('../analytics/tracker.js', () => ({ track: vi.fn() }));
vi.mock('../cart/cart-store.js', () => ({ cartStore: mocks.cartStore }));
vi.mock('../storefront-api/products.js', () => ({
  fetchStorefrontProductBySlug: mocks.fetchProduct,
}));
vi.mock('../storefront-api/customer-context.js', () => ({
  createCustomerContextClient: () => ({ fetchPurchaseContext: () => Promise.resolve(null) }),
}));
vi.mock('../storefront-api/auth.js', () => ({
  createStorefrontAuthClient: () => ({
    getSession: () => Promise.resolve({ status: 'anonymous' }),
    createLoginUrl: (returnTo: string) =>
      `https://api.example.com/auth/login?return_to=${returnTo}`,
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

async function renderPanel(product: StorefrontProduct) {
  mocks.fetchProduct.mockResolvedValue(product);
  const result = {} as { current: ReturnType<typeof usePurchasePanel> };
  function Probe() {
    result.current = usePurchasePanel({
      storefrontApi: { baseUrl: 'https://api.example.com', publishableKey: 'pk_test' },
      slug: product.slug,
      cartSeed: { slug: product.slug, title: 'Gift Card' },
    });
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root?.render(createElement(Probe)));
  await act(async () => {});
  return result;
}

const VARIATION = { id: 'var_1', price: 10000, isDefault: true };

describe('usePurchasePanel purchase', () => {
  it('says a gift card is a gift card, and has no plain add for it', async () => {
    const purchase = { kind: 'gift-card', amountsCents: [10000], messageMaxLength: 500 } as const;
    const panel = await renderPanel({
      id: 'prod_gift',
      slug: 'gift-card',
      name: 'Gift Card',
      defaultVariation: VARIATION,
      variations: [VARIATION],
      purchase: { ...purchase, amountsCents: [...purchase.amountsCents] },
    });
    expect(panel.current.purchase?.kind).toBe('gift-card');
    expect(panel.current.addInput).toBeNull();
    expect(panel.current.view.state).toBe('degraded');
  });

  it('keeps the plain add for a product, and says what the read said', async () => {
    const panel = await renderPanel({
      id: 'prod_wine',
      slug: 'wine',
      name: 'Wine',
      defaultVariation: VARIATION,
      variations: [VARIATION],
      purchase: { kind: 'product' },
    });
    expect(panel.current.purchase).toEqual({ kind: 'product' });
    expect(panel.current.addInput?.purchaseOptionId).toBe('var_1');
  });
});
