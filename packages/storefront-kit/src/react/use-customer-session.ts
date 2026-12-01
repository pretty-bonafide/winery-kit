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
 * page has; every caller shares that one request. Pass the same value the
 * cart's `CartRuntime` gets, `tokenStorageKey` included: a sign-out removes
 * the cart token under that key. Sign in and out with
 * `customerSessionStore.signIn()` / `.signOut()`.
 */
export function useCustomerSession(
  storefrontApi?: StorefrontApiConfig & { tokenStorageKey?: string },
): CustomerSessionState {
  // By value, so a caller that builds the config inline does not re-run this.
  const baseUrl = storefrontApi?.baseUrl;
  const publishableKey = storefrontApi?.publishableKey;
  const tokenStorageKey = storefrontApi?.tokenStorageKey;

  useEffect(() => {
    if (baseUrl === undefined || publishableKey === undefined) return;
    customerSessionStore.configure({ storefrontApi: { baseUrl, publishableKey, tokenStorageKey } });
  }, [baseUrl, publishableKey, tokenStorageKey]);

  return useSyncExternalStore(
    customerSessionStore.subscribe,
    customerSessionStore.getSnapshot,
    customerSessionStore.getServerSnapshot,
  );
}
