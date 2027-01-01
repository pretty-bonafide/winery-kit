import { useEffect, useState } from 'react';
import { productAddedToCartEvent } from '../analytics/cart-add-event.js';
import { track } from '../analytics/tracker.js';
import { cartStore } from '../cart/cart-store.js';
import type { CartAddInput, CartErrorPayload } from '../cart/cart-types.js';
import { toCartErrorPayload } from '../cart/cart-types.js';
import { useCartStore } from './use-cart-store.js';

export type AddToCartStatus = 'idle' | 'adding' | 'added' | 'error';

interface UseAddToCartOptions {
  resetDelayMs?: number;
}

/** Adds any kind of cart line. A gift-card or configured-bundle add stays
 * `adding` until the platform answers; a refusal ends in `error`, whose
 * `refusal` says why and whose `message` is the platform's, shown as given. */
export function useAddToCart(defaultInput?: CartAddInput, options: UseAddToCartOptions = {}) {
  const { isConfigured, isMutating, isSigningOut } = useCartStore();
  const [status, setStatus] = useState<AddToCartStatus>('idle');
  const [error, setError] = useState<CartErrorPayload | null>(null);
  const resetDelayMs = options.resetDelayMs ?? 1600;

  useEffect(() => {
    if (status !== 'added') return;

    const timeout = window.setTimeout(() => setStatus('idle'), resetDelayMs);
    return () => window.clearTimeout(timeout);
  }, [resetDelayMs, status]);

  async function addToCart(input = defaultInput) {
    if (!input) return null;

    setError(null);
    setStatus('adding');

    const quantity = input.kind === 'gift-card' ? 1 : (input.quantity ?? 1);
    try {
      const cart = await cartStore.addItem(
        input.kind === 'gift-card' ? input : { ...input, quantity },
      );
      setStatus('added');
      const event = productAddedToCartEvent(input);
      if (event) track(event);
      return cart;
    } catch (requestError) {
      setError(toCartErrorPayload(requestError));
      setStatus('error');
      return null;
    }
  }

  return {
    addToCart,
    error,
    isAdding: status === 'adding',
    isConfigured,
    isMutating,
    isSigningOut,
    status,
  };
}
