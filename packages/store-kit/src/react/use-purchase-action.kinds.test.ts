import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartAddInput, CartLine, CartSnapshot } from '../cart/cart-types.js';
import { usePurchaseAction } from './use-purchase-action.js';

// The action takes any kind of add. The cart is a fixed snapshot; the commerce
// read is a spy that answers what each test sets.
const mocks = vi.hoisted(() => ({
  cart: null as CartSnapshot | null,
  addItem: vi.fn(),
  variationCommerce: vi.fn(),
  availability: null as unknown,
}));

vi.mock('../analytics/tracker.js', () => ({ track: vi.fn() }));
vi.mock('../cart/cart-store.js', () => ({ cartStore: { addItem: mocks.addItem } }));
vi.mock('./use-cart-store.js', () => ({
  useCartStore: () => ({ cart: mocks.cart, isConfigured: true, isMutating: false }),
}));
vi.mock('./use-customer-commerce.js', () => ({
  useVariationCommerce: (variationId: string | undefined) => {
    mocks.variationCommerce(variationId);
    return {
      availability: variationId ? mocks.availability : null,
      commerce: {
        availability: variationId ? [mocks.availability] : null,
        isLoading: false,
        variationIds: variationId ? [variationId] : [],
      },
      pricing: null,
    };
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function renderAction(options: Parameters<typeof usePurchaseAction>[0]) {
  const result = {} as { current: ReturnType<typeof usePurchaseAction> };
  function Probe() {
    result.current = usePurchaseAction(options);
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root?.render(createElement(Probe)));
  return result;
}

function cartWith(lines: CartLine[]): CartSnapshot {
  return {
    id: 'cart-1',
    currency: 'USD',
    itemCount: lines.reduce((total, line) => total + line.quantity, 0),
    subtotal: 0,
    checkoutUrl: '',
    lines,
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

const WINE: CartAddInput = {
  productId: 'cab-2022',
  purchaseOptionId: 'var-750',
  quantity: 1,
  display: { title: 'Cabernet 2022', unitPrice: 4500 },
};

const GIFT: CartAddInput = {
  kind: 'gift-card',
  productId: 'prod_gift',
  productSlug: 'gift-card',
  amountCents: 10000,
  recipientEmail: 'friend@example.com',
  display: { title: 'Gift Card' },
};

const PAIR: CartAddInput = {
  kind: 'configured-bundle',
  productVariationId: 'var_pack',
  productSlug: '2026-holiday-pack',
  choices: [
    { candidateVariationId: 'ranks', units: 1 },
    { candidateVariationId: 'hermosillo', units: 1 },
  ],
  expectedUnitPriceCents: 13500,
  quantity: 1,
};

const PAIR_LINE: CartLine = {
  id: 'item_pair',
  productId: '2026-holiday-pack',
  purchaseOptionId: 'var_pack',
  variantId: 'var_pack',
  title: 'Pick a Pair',
  quantity: 2,
  unitPrice: 13500,
  configuration: {
    choices: [
      { candidateVariationId: 'hermosillo', units: 1 },
      { candidateVariationId: 'ranks', units: 1 },
    ],
    modifierIds: [],
  },
};

const OTHER_PAIR_LINE: CartLine = {
  ...PAIR_LINE,
  id: 'item_other_pair',
  quantity: 1,
  configuration: { choices: [{ candidateVariationId: 'ranks', units: 2 }], modifierIds: [] },
};

const GIFT_LINE: CartLine = {
  id: 'item_gift',
  productId: 'gift-card',
  title: 'Gift Card',
  quantity: 1,
  unitPrice: 10000,
  giftCard: { amountCents: 10000, recipientEmail: 'friend@example.com' },
  quantityFixed: true,
};

const PURCHASABLE = { productVariationId: 'var-750', canAddToCart: true, permission: 'purchase' };

beforeEach(() => {
  mocks.cart = cartWith([]);
  mocks.addItem.mockReset();
  mocks.addItem.mockResolvedValue({});
  mocks.variationCommerce.mockReset();
  mocks.availability = PURCHASABLE;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe('usePurchaseAction with a product add (unchanged)', () => {
  it("checks the add's variation and counts its line", () => {
    mocks.cart = cartWith([
      {
        id: 'l1',
        productId: 'cab-2022',
        purchaseOptionId: 'var-750',
        title: 'Cab',
        quantity: 3,
        unitPrice: 4500,
      },
    ]);
    const action = renderAction({ input: WINE });
    expect(mocks.variationCommerce).toHaveBeenLastCalledWith('var-750');
    expect(action.current.disabled).toBe(false);
    expect(action.current.quantityInCart).toBe(3);
    expect(action.current.quantityLabel).toBe('3 in cart');
  });

  it('is unavailable when the commerce read denies the variation', () => {
    mocks.availability = { ...PURCHASABLE, canAddToCart: false };
    const action = renderAction({ input: WINE });
    expect(action.current.disabledReason).toBe('unavailable');
    expect(action.current.label).toBe('UNAVAILABLE');
  });
});

describe('usePurchaseAction with a gift card', () => {
  it('adds the card as given and is never "in cart"', async () => {
    mocks.cart = cartWith([GIFT_LINE]);
    const action = renderAction({ input: GIFT, policy: { kind: 'resolved', canPurchase: true } });
    expect(action.current.disabled).toBe(false);
    expect(action.current.quantityInCart).toBe(0);
    expect(action.current.quantityLabel).toBeNull();

    await act(async () => action.current.submit());

    expect(mocks.addItem).toHaveBeenCalledExactlyOnceWith(GIFT);
  });

  it('runs no commerce check, even on the default policy', () => {
    mocks.availability = { ...PURCHASABLE, canAddToCart: false };
    const action = renderAction({ input: GIFT });
    expect(mocks.variationCommerce).not.toHaveBeenCalledWith(expect.any(String));
    expect(action.current.disabledReason).toBeNull();
  });

  it('follows a resolved policy', () => {
    const action = renderAction({ input: GIFT, policy: { kind: 'resolved', canPurchase: false } });
    expect(action.current.disabledReason).toBe('unavailable');
  });
});

describe('usePurchaseAction with a configured bundle', () => {
  it('counts only the line with the same choice', () => {
    mocks.cart = cartWith([PAIR_LINE, OTHER_PAIR_LINE]);
    const action = renderAction({ input: PAIR, policy: { kind: 'resolved', canPurchase: true } });
    expect(action.current.quantityInCart).toBe(2);
    expect(action.current.quantityLabel).toBe('2 in cart');
  });

  it("never counts a product line on the bundle's variation", () => {
    mocks.cart = cartWith([{ ...PAIR_LINE, configuration: undefined }]);
    const action = renderAction({ input: PAIR, policy: { kind: 'resolved', canPurchase: true } });
    expect(action.current.quantityInCart).toBe(0);
  });

  it('adds the bundle with its quantity', async () => {
    const action = renderAction({ input: PAIR, policy: { kind: 'resolved', canPurchase: true } });
    await act(async () => action.current.submit());
    expect(mocks.addItem).toHaveBeenCalledExactlyOnceWith({ ...PAIR, quantity: 1 });
    expect(mocks.variationCommerce).not.toHaveBeenCalledWith(expect.any(String));
  });
});
