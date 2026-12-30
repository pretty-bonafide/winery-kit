import { useEffect } from 'react';
import { cartStore } from '../cart/cart-store.js';
import { restCartAdapter } from '../cart/rest-cart-client.js';
import type { StorefrontApiConfig } from '../storefront-api/config.js';
import { customerCommerceStore } from '../storefront-api/customer-commerce-store.js';
import { createStorefrontApiCartAdapter } from '../cart/storefront-api-cart-adapter.js';
import { configureUtmStorage } from '../utm/storage.js';
import { noteCartSendsCookies } from './legacy-session-warning.js';
interface StorefrontApiRuntimeConfig extends StorefrontApiConfig {
  checkoutOrigin?: string;
  tokenStorageKey?: string;
}

interface CartRuntimeProps {
  /** The public storefront API on the store's host. Cart and checkout requests
   * carry the store's sign-in cookies (`credentials: 'include'`), so the
   * platform decides each one for the customer signed in on the store, or for
   * an anonymous visitor. They never wait for a session read.
   * Absent (Storefront API unconfigured) the store keeps the default REST
   * adapter, which the site points at its mock cart routes. */
  storefrontApi?: StorefrontApiRuntimeConfig;
  /** 0.7.x sites only: the site's same-origin `/api/store` proxy, which
   * attaches the customer token the SITE holds to the customer-context reads
   * (member pricing, entitlement availability, memberships). Supplying it says
   * the site still holds its own session, so the runtime behaves exactly as
   * 0.7.2 did: cart requests carry no cookies (`credentials: 'omit'`). This
   * prop is the ONLY 0.7.x switch for the cart: the runtime cannot see a
   * panel's `session`, so a 0.7.x site must pass it here (a page whose panel
   * gets `session` without it logs one `console.warn`). */
  customerContextApi?: StorefrontApiRuntimeConfig;
  /** Override for sites that predate the kit and must keep their original
   * localStorage attribution key (e.g. `acme_utm_v1`). */
  utmStorageKey?: string;
  /** Variation ids visible on the current page. The runtime reads customer
   * pricing, entitlement availability, and memberships in one request. */
  variationIds?: string[];
}

export default function CartRuntime({
  storefrontApi,
  customerContextApi,
  utmStorageKey,
  variationIds = [],
}: CartRuntimeProps) {
  const customerContextConfig = customerContextApi ?? storefrontApi;
  // A 0.7.x site holds its own session: its cart requests stay cookieless.
  const siteHoldsSession = customerContextApi !== undefined;

  useEffect(() => {
    if (utmStorageKey) configureUtmStorage({ storageKey: utmStorageKey });
  }, [utmStorageKey]);

  useEffect(() => {
    cartStore.configure({
      adapter: storefrontApi
        ? createStorefrontApiCartAdapter(
            siteHoldsSession ? { ...storefrontApi, credentials: 'omit' } : storefrontApi,
          )
        : restCartAdapter,
    });
    if (storefrontApi && !siteHoldsSession) noteCartSendsCookies();
    // The store's state says when it failed.
    cartStore.refresh().catch(() => {});
  }, [storefrontApi, siteHoldsSession]);

  useEffect(() => {
    customerCommerceStore.configure({
      storefrontApi: customerContextConfig,
      variationIds,
      siteHoldsSession,
    });
  }, [customerContextConfig, siteHoldsSession, variationIds]);

  return null;
}
