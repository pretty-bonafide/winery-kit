import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cartStore } from '../cart/cart-store';
import type { CartAdapter, CartLineView, CartSnapshot } from '../cart/cart-types';
import { CartSidebar, CartSidebarView } from './CartSidebar.js';
import { exampleCartSidebarThemes } from './cart-sidebar-example-themes.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GIFT: CartLineView = {
  id: 'gift-1',
  productId: 'gift-card',
  title: 'Gift Card',
  unitPrice: 10000,
  purchaseQty: 1,
  mode: 'purchase',
  giftCard: { amountCents: 10000, recipientEmail: 'jo@example.com' },
  quantityFixed: true,
};

const PACK: CartLineView = {
  id: 'pack-1',
  productId: '2026-holiday-pack',
  title: '2026 Holiday Pack',
  unitPrice: 13500,
  purchaseQty: 1,
  mode: 'purchase',
  components: [
    { title: '2022 Among the Ranks — Bottle', quantity: 1 },
    { title: '2022 Hermosillo — Bottle', quantity: 1 },
  ],
};

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
});

function mount(element: ReturnType<typeof createElement>) {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(element));
  return container;
}

function renderView(lines: CartLineView[], props: Record<string, unknown> = {}) {
  const onRemove = vi.fn();
  const onUpdateQuantity = vi.fn();
  const container = mount(
    createElement(CartSidebarView, {
      theme: exampleCartSidebarThemes.noir,
      lines,
      onClose: vi.fn(),
      onCheckout: vi.fn(),
      onRemove,
      onUpdateQuantity,
      ...props,
    }),
  );
  return { container, onRemove, onUpdateQuantity };
}

function lineOf(container: HTMLElement, title: string) {
  return [...container.querySelectorAll<HTMLElement>('.pgc-item')].find((item) =>
    item.textContent?.includes(title),
  );
}

describe('CartSidebarView gift-card lines', () => {
  it('shows the amount and recipient, with Remove and no quantity stepper', () => {
    const { container, onRemove } = renderView([GIFT]);
    const line = lineOf(container, 'Gift Card');

    expect(line?.querySelector('.pgc-stepper')).toBeNull();
    expect(line?.querySelector('.pgc-price')?.textContent).toBe('$100');
    expect(line?.querySelector('.pgc-recipient')?.textContent).toBe('For jo@example.com');

    act(() => line?.querySelector<HTMLButtonElement>('.pgc-remove')?.click());
    expect(onRemove).toHaveBeenCalledWith('gift-1');
  });

  it('shows no recipient caption for a card stored without one', () => {
    const { container } = renderView([{ ...GIFT, giftCard: { amountCents: 10000 } }]);
    expect(container.querySelector('.pgc-recipient')).toBeNull();
    expect(container.querySelector('.pgc-stepper')).toBeNull();
  });

  it('lets the site reword the recipient caption', () => {
    const { container } = renderView([GIFT], {
      recipientCaption: (giftCard: { recipientEmail?: string }) => `To: ${giftCard.recipientEmail}`,
    });
    expect(container.querySelector('.pgc-recipient')?.textContent).toBe('To: jo@example.com');
  });

  it('keeps the stepper on a configured bundle, captioned with its wines', () => {
    const { container } = renderView([GIFT, PACK]);
    const pack = lineOf(container, '2026 Holiday Pack');

    expect(pack?.querySelector('.pgc-stepper')).not.toBeNull();
    expect(pack?.querySelector('.pgc-includes')?.textContent).toBe(
      'Includes: 2022 Among the Ranks — Bottle · 2022 Hermosillo — Bottle',
    );
  });
});

describe('CartSidebarView footer', () => {
  it('labels the amount Subtotal and counts no bottles', () => {
    const { container } = renderView([GIFT, PACK]);
    const footer = container.querySelector('.pgc-total-purchase');

    expect(footer?.querySelector('.pgc-total-sub-label')?.textContent).toBe('Subtotal');
    expect(footer?.querySelector('.pgc-total-sub')?.textContent).toBe('$235');
    expect(footer?.textContent).not.toMatch(/bottle/i);
  });
});

describe('CartSidebar maps cart lines', () => {
  it('draws a gift-card cart line remove-only', () => {
    const cart: CartSnapshot = {
      id: 'c',
      currency: 'USD',
      itemCount: 1,
      subtotal: 10000,
      checkoutUrl: '',
      lines: [
        {
          id: 'gift-1',
          productId: 'gift-card',
          title: 'Gift Card',
          quantity: 1,
          unitPrice: 10000,
          giftCard: { amountCents: 10000, recipientEmail: 'jo@example.com' },
          quantityFixed: true,
        },
      ],
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const adapter: CartAdapter = {
      getCart: vi.fn(async () => cart),
      addItem: vi.fn(async () => cart),
      updateItem: vi.fn(async () => cart),
      removeItem: vi.fn(async () => cart),
      createCheckout: vi.fn(async () => ({ url: 'https://checkout.example' })),
    };
    cartStore.configure({ adapter, initialCart: cart });
    act(() => cartStore.openSidebar());

    const container = mount(createElement(CartSidebar, { theme: exampleCartSidebarThemes.noir }));

    expect(container.querySelector('.pgc-stepper')).toBeNull();
    expect(container.querySelector('.pgc-recipient')?.textContent).toBe('For jo@example.com');
    act(() => cartStore.closeSidebar());
  });
});
