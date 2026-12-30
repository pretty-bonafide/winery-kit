import { useEffect, useSyncExternalStore } from 'react';
import type { StorefrontApiConfig } from '../storefront-api/config.js';
import {
  type CustomerSessionState,
  customerSessionStore,
} from '../storefront-api/customer-session-store.js';

/**
 * The page's shared sign-in on the store: `pending` until the one session read
 * ends, then `authenticated`, `anonymous`, or `unknown` (the read failed; render
 * it as signed out). For an account link or any island that shows sign-in
 * state.
 *
 * Pass `storefrontApi` so the island starts the read when nothing else on the
 * page has; every caller shares that one request. A sign-out sends and removes
 * the token of the cart the page uses. It looks under this value's
 * `tokenStorageKey` only on a page without a `CartRuntime`, or with a cart
 * adapter the kit did not make, so pass the same value the `CartRuntime` gets.
 * Sign in and out with `customerSessionStore.signIn()` / `.signOut()`.
 */
export function useCustomerSession(
  storefrontApi?: StorefrontApiConfig & { tokenStorageKey?: string },
): CustomerSessionState {
  // By value, so a caller that builds the config inline does not re-run this.
  const baseUrl = storefrontApi?.baseUrl;
  const publishableKey = storefrontApi?.publishableKey;
  const tokenStorageKey = storefrontApi?.tokenStorageKey;
  const showCustomerPrices = storefrontApi?.showCustomerPrices;

  useEffect(() => {
    if (baseUrl === undefined || publishableKey === undefined) return;
    customerSessionStore.configure({
      storefrontApi: { baseUrl, publishableKey, tokenStorageKey, showCustomerPrices },
    });
  }, [baseUrl, publishableKey, tokenStorageKey, showCustomerPrices]);

  return useSyncExternalStore(
    customerSessionStore.subscribe,
    customerSessionStore.getSnapshot,
    customerSessionStore.getServerSnapshot,
  );
}
