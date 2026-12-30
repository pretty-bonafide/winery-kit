import { useSyncExternalStore } from 'react';
import type { PriceRead, SizePricing } from '../pdp/shown-price.js';
import type { StorefrontApiConfig } from '../storefront-api/config.js';
import {
  type CustomerSessionState,
  customerSessionStore,
} from '../storefront-api/customer-session-store.js';
import { useCustomerSession } from './use-customer-session.js';

const subscribe = customerSessionStore.subscribe;
const settled = customerSessionStore.getShowCustomerPrices;

/** Whether prices follow the session on this page: as the page's first
 * configuration says for all of them, and until there is one as `storefrontApi`
 * says. */
export function useShowsCustomerPrices(storefrontApi: StorefrontApiConfig | undefined) {
  const setting = useSyncExternalStore(subscribe, settled, () => undefined);
  return setting ?? storefrontApi?.showCustomerPrices ?? false;
}

/** The page's session, for a card's price. A card without `showCustomerPrices`
 * starts no read for it, and is heard only where the page has the setting, which
 * then warns. */
export function usePriceSession(storefrontApi: StorefrontApiConfig | undefined) {
  const shows = useShowsCustomerPrices(storefrontApi);
  const speaks = shows || storefrontApi?.showCustomerPrices;
  return { shows, session: useCustomerSession(speaks ? storefrontApi : undefined) };
}

/** What a page on the shared session knows of a price. `undefined`: this site
 * shows no customer's own prices, or this visitor has none to wait for, and sees
 * what they always did. */
export function priceReadOf(
  shows: boolean,
  { status, customPrices }: CustomerSessionState,
  pricing: readonly SizePricing[] | null,
  hasFailed: boolean,
): PriceRead | undefined {
  if (!shows) return undefined;
  if (status === 'pending' || customPrices === 'away' || customPrices === 'checking')
    return 'loading';
  if (status === 'unknown' || customPrices === 'failed') return 'failed';
  if (!customPrices) return undefined;
  return pricing ?? (hasFailed ? 'failed' : 'loading');
}
