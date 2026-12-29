import { useEffect, useState, useSyncExternalStore } from 'react';
import { cartStore } from '../cart/cart-store.js';
import { cartTokenInUse } from '../cart/cart-token-sign-out.js';
import type { SavedCart } from '../cart/cart-types.js';
import { useCustomerSession } from './use-customer-session.js';

/** What waits in the signed-in customer's cart on the store, asked each time the
 * drawer opens. A close, another customer, another cart token or a sign-out
 * drops the answer, one still under way included; an open drawer then asks for
 * the new customer or token. A failed read is `null`, like nothing to show. */
export function useSavedCart(isOpen: boolean): SavedCart | null {
  const customerId = useCustomerSession().customer?.id;
  const cartToken = useSyncExternalStore(cartStore.subscribe, cartTokenInUse, () => null);
  const [savedCart, setSavedCart] = useState<SavedCart | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new token asks again.
  useEffect(() => {
    if (!isOpen || customerId === undefined) return;
    let isCurrent = true;
    cartStore.readSavedCart().then(
      (answer) => {
        if (isCurrent) setSavedCart(answer);
      },
      () => undefined,
    );
    return () => {
      isCurrent = false;
      setSavedCart(null);
    };
  }, [isOpen, customerId, cartToken]);

  return savedCart;
}
