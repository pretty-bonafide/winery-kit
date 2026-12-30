// Functional core: which price a page shows for one size, from its price read.
// Retail is a result, never a fallback: a read that failed, or a good answer
// without the size, is a price that didn't load.
import type { VariationPricing } from '../storefront-api/customer-context.js';

/** The page's price read: under way, failed (or cut off), or its answer. */
export type PriceRead = 'loading' | 'failed' | readonly VariationPricing[];

/** `cents` is the price before promotions. `own` is a price this customer has. */
export type ShownPrice =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'retail'; cents: number }
  | { kind: 'own'; cents: number };

export function shownPrice(variationId: string, read: PriceRead): ShownPrice {
  if (read === 'loading' || read === 'failed') return { kind: read };
  const entry = read.find((each) => each.variationId === variationId);
  if (!entry) return { kind: 'failed' };
  if (entry.basePriceKind !== 'custom') return { kind: 'retail', cents: entry.retailPrice };
  if (entry.basePrice === undefined) return { kind: 'failed' };
  return { kind: 'own', cents: entry.basePrice };
}
