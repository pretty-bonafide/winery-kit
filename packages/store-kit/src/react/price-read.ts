import type { PriceRead, SizePricing } from '../pdp/shown-price.js';
import type { CustomerSessionState } from '../storefront-api/customer-session-store.js';

/** What a page on the shared session knows of a price. `undefined`: this
 * visitor has no price of their own to wait for, and sees what they always did. */
export function priceReadOf(
  { status, customPrices }: CustomerSessionState,
  pricing: readonly SizePricing[] | null,
  hasFailed: boolean,
): PriceRead | undefined {
  if (status === 'pending' || customPrices === 'away' || customPrices === 'checking')
    return 'loading';
  if (status === 'unknown' || customPrices === 'failed') return 'failed';
  if (!customPrices) return undefined;
  return pricing ?? (hasFailed ? 'failed' : 'loading');
}
