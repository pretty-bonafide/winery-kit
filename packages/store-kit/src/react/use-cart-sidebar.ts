import { useMemo } from 'react';
import { track } from '../analytics/tracker.js';
import { cartStore } from '../cart/cart-store.js';
import type { CartLine, CartPriceStatus } from '../cart/cart-types.js';
import {
  type CustomerSessionState,
  customerSessionStore,
} from '../storefront-api/customer-session-store.js';
import { useCartStore } from './use-cart-store.js';
import { useCustomerSession } from './use-customer-session.js';

const NO_LINES: CartLine[] = [];

/** On a page that was left and came back, the customer's own prices wait for the
 * same check in the drawer as beside the wine. */
function priceStatusOf({ status, customPrices }: CustomerSessionState): CartPriceStatus | null {
  if (status !== 'authenticated' || !customPrices || customPrices === 'on') return null;
  return customPrices === 'failed' ? 'failed' : 'loading';
}

export function useCartSidebar() {
  const state = useCartStore();
  const cartLines = state.cart?.lines ?? NO_LINES;
  const hidden = priceStatusOf(useCustomerSession());
  const lines = useMemo(
    () => (hidden ? cartLines.map((line) => ({ ...line, priceStatus: hidden })) : cartLines),
    [cartLines, hidden],
  );
  const itemCount = state.cart?.itemCount ?? 0;
  const subtotal = state.cart?.subtotal ?? 0;

  return {
    ...state,
    closeCart: () => cartStore.closeSidebar(),
    checkout: () => {
      track({ type: 'checkout_started', cartItemCount: itemCount, cartSubtotalCents: subtotal });
      return cartStore.checkout();
    },
    itemCount,
    lines,
    openCart: () => cartStore.openSidebar(),
    removeItem: (lineId: string) => cartStore.removeItem(lineId),
    retryRead: () => (hidden ? customerSessionStore.retryRead() : cartStore.retryRead()),
    setOpen: (open: boolean) => {
      if (open) cartStore.openSidebar();
      else cartStore.closeSidebar();
    },
    subtotal,
    updateQuantity: (lineId: string, quantity: number) => cartStore.updateItem(lineId, quantity),
  };
}
