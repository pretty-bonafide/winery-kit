import { useEffect, useState, useSyncExternalStore } from 'react';
import { cartStore } from '../cart/cart-store.js';
import { cartTokenInUse } from '../cart/cart-token-sign-out.js';
import type { SavedCart } from '../cart/cart-types.js';
import { useCustomerSession } from './use-customer-session.js';

/** What waits in the signed-in customer's cart on the store, asked each time the
 * drawer opens. A close, another customer, another cart token or a sign-out
 * drops the answer, one still under way included; an open drawer then asks for
 * the new customer or token. An answer counts only for the customer and token it
 * was asked for. A failed read is `null`, like nothing to show. */
export function useSavedCart(isOpen: boolean): SavedCart | null {
  const customerId = useCustomerSession().customer?.id;
  const cartToken = useSyncExternalStore(cartStore.subscribe, cartTokenInUse, () => null);
  const [savedCart, setSavedCart] = useState<{
    answer: SavedCart | null;
    customerId: string;
    cartToken: string | null;
  } | null>(null);

  useEffect(() => {
    if (!isOpen || customerId === undefined) return;
    let isCurrent = true;
    cartStore.readSavedCart().then(
      (answer) => {
        if (isCurrent) setSavedCart({ answer, customerId, cartToken });
      },
      () => undefined,
    );
    return () => {
      isCurrent = false;
      setSavedCart(null);
    };
  }, [isOpen, customerId, cartToken]);

  const isCurrent = savedCart?.customerId === customerId && savedCart?.cartToken === cartToken;
  return isCurrent ? savedCart.answer : null;
}
