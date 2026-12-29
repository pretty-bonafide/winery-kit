// Functional core: which price a page shows for one size, from its price read.
// Retail is a result, never a fallback: a read that failed, or a good answer
// without the size, is a price that didn't load.
import type { VariationPricing } from '../storefront-api/customer-context.js';

/** The page's price read: under way, failed (or cut off), or its answer. */
export type PriceRead = 'loading' | 'failed' | readonly VariationPricing[];

/** What promotions take off a customer's own price. */
export interface OwnPricePromotion {
  /** The promotions' names, as the platform has them. */
  name?: string;
  offCents: number;
  payCents: number;
}

/** `cents` is the price before promotions. `own` is a price this customer has;
 * `retailCents` is what everyone else pays. */
export type ShownPrice =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'retail'; cents: number }
  | { kind: 'own'; cents: number; retailCents: number; promotion?: OwnPricePromotion };

export function shownPrice(variationId: string | undefined, read: PriceRead): ShownPrice {
  if (read === 'loading' || read === 'failed') return { kind: read };
  const entry = read.find((each) => each.variationId === variationId);
  if (!entry) return { kind: 'failed' };
  const { retailPrice, basePrice, customerPrice, appliedPromotions } = entry;
  if (entry.basePriceKind !== 'custom') return { kind: 'retail', cents: retailPrice };
  if (basePrice === undefined) return { kind: 'failed' };
  const own = { kind: 'own' as const, cents: basePrice, retailCents: retailPrice };
  if (customerPrice >= basePrice) return own;
  const name = appliedPromotions.map((promotion) => promotion.name).join(', ') || undefined;
  return {
    ...own,
    promotion: { name, offCents: basePrice - customerPrice, payCents: customerPrice },
  };
}
