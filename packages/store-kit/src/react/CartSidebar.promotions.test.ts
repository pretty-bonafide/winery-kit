import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CartLineView, CartPromotionView } from '../cart/cart-types';
import { CartSidebarView } from './CartSidebar.js';
import { exampleCartSidebarThemes } from './cart-sidebar-example-themes.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WINE: CartLineView = {
  id: 'line-1',
  productId: 'cabernet',
  title: 'Cabernet',
  unitPrice: 5200,
  purchaseQty: 2,
  mode: 'purchase',
};

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
});

function renderFooter(promotions: CartPromotionView[]) {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      createElement(CartSidebarView, {
        theme: exampleCartSidebarThemes.noir,
        lines: [WINE],
        promotions,
        onClose: vi.fn(),
        onCheckout: vi.fn(),
        onRemove: vi.fn(),
        onUpdateQuantity: vi.fn(),
      }),
    ),
  );
  const footer = container.querySelector<HTMLElement>('.pgc-footer');
  return footer?.textContent ?? '';
}

describe('CartSidebarView footer promotions', () => {
  it('shows what the promotions save and a total of the subtotal less that saving', () => {
    const footer = renderFooter([
      {
        id: 'promo_spring',
        title: 'Spring Sale',
        applied: true,
        savings: 1040,
      },
      { id: 'promo_ship', title: 'Free ground shipping', applied: true },
    ]);

    expect(footer).toContain('Subtotal$104');
    expect(footer).toContain('Spring Sale−$10.40');
    expect(footer).toContain('You save$10.40');
    expect(footer).toContain('Total$93.60');
    expect(footer).toContain('Before shipping and tax');
  });

  it('shows neither a saving nor a total when the only applied promotion is free shipping', () => {
    const footer = renderFooter([
      { id: 'promo_ship', title: 'Free ground shipping', applied: true },
    ]);

    expect(footer).toContain('Free ground shipping');
    expect(footer).not.toContain('You save');
    expect(footer).not.toContain('Total');
  });
});
