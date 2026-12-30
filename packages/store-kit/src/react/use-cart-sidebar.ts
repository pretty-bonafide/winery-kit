import { track } from '../analytics/tracker.js';
import { cartStore } from '../cart/cart-store.js';
import type { CartLine } from '../cart/cart-types.js';
import { useCartStore } from './use-cart-store.js';

const NO_LINES: CartLine[] = [];

export function useCartSidebar() {
  const state = useCartStore();
  const lines = state.cart?.lines ?? NO_LINES;
  const itemCount = state.cart?.itemCount ?? 0;
  const subtotal = state.cart?.subtotal ?? 0;
  const isSubtotalKnown =
    !state.cart?.subtotalFailed &&
    lines.every((line) => !line.priceStatus || state.lineSync[line.id]?.notAdded);

  return {
    ...state,
    closeCart: () => cartStore.closeSidebar(),
    checkout: () => {
      track({
        type: 'checkout_started',
        cartItemCount: itemCount,
        ...(isSubtotalKnown ? { cartSubtotalCents: subtotal } : {}),
      });
      return cartStore.checkout();
    },
    itemCount,
    lines,
    openCart: () => cartStore.openSidebar(),
    removeItem: (lineId: string) => cartStore.removeItem(lineId),
    retryRead: () => cartStore.retryRead(),
    setOpen: (open: boolean) => {
      if (open) cartStore.openSidebar();
      else cartStore.closeSidebar();
    },
    subtotal,
    updateQuantity: (lineId: string, quantity: number) => cartStore.updateItem(lineId, quantity),
  };
}
