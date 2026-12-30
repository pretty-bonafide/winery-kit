import type { PriceRead, SizePricing } from '../pdp/shown-price.js';
import type { StorefrontApiConfig } from '../storefront-api/config.js';
import type { CustomerSessionState } from '../storefront-api/customer-session-store.js';
import { useCustomerSession } from './use-customer-session.js';

/** The page's session, for a price. Only a site with `showCustomerPrices` starts
 * the read for it. */
export function usePriceSession(storefrontApi: StorefrontApiConfig | undefined) {
  return useCustomerSession(storefrontApi?.showCustomerPrices ? storefrontApi : undefined);
}

/** Whether prices follow the session on this page. The page's session says so for
 * all of them; `storefrontApi` for the first render, before it has heard. */
export function showsCustomerPrices(
  storefrontApi: StorefrontApiConfig | undefined,
  session: CustomerSessionState,
) {
  return Boolean(storefrontApi?.showCustomerPrices || session.showCustomerPrices);
}

/** What a page on the shared session knows of a price. `undefined`: this site
 * shows no customer's own prices, or this visitor has none to wait for, and sees
 * what they always did. */
export function priceReadOf(
  storefrontApi: StorefrontApiConfig | undefined,
  session: CustomerSessionState,
  pricing: readonly SizePricing[] | null,
  hasFailed: boolean,
): PriceRead | undefined {
  if (!showsCustomerPrices(storefrontApi, session)) return undefined;
  const { status, customPrices } = session;
  if (status === 'pending' || customPrices === 'away' || customPrices === 'checking')
    return 'loading';
  if (status === 'unknown' || customPrices === 'failed') return 'failed';
  if (!customPrices) return undefined;
  return pricing ?? (hasFailed ? 'failed' : 'loading');
}
