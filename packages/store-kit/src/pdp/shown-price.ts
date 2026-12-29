// Functional core: which price a page shows for one size, from its price read.
// Retail is a result, never a fallback: a read that failed, or a good answer
// without the size, is a price that didn't load.
import { formatUsdCents } from '../money.js';
import type { BasePrice, VariationPricing } from '../storefront-api/customer-context.js';

/** One size in an answer. A list's answer (`POST /pricing/base`) has no
 * promotions, so nothing after them. */
export type SizePricing = BasePrice &
  Partial<Pick<VariationPricing, 'customerPrice' | 'appliedPromotions'>>;

/** The page's price read: under way, failed (or cut off), or its answer. */
export type PriceRead = 'loading' | 'failed' | readonly SizePricing[];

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
  const { retailPrice, basePrice, customerPrice, appliedPromotions = [] } = entry;
  if (entry.basePriceKind !== 'custom') return { kind: 'retail', cents: retailPrice };
  if (basePrice === undefined) return { kind: 'failed' };
  const own = { kind: 'own' as const, cents: basePrice, retailCents: retailPrice };
  if (customerPrice === undefined || customerPrice >= basePrice) return own;
  const name = appliedPromotions.map((promotion) => promotion.name).join(', ') || undefined;
  return {
    ...own,
    promotion: { name, offCents: basePrice - customerPrice, payCents: customerPrice },
  };
}

/** What a list card shows for a wine: its lowest price before promotions.
 * `isFrom`: its sizes differ in price. `price` ("from $40") and `retailNote`
 * ("Retail price from $48") are the texts, each with "from" where the sizes
 * differ in that amount. */
export type CardPrice =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'retail'; cents: number; isFrom: boolean; price: string }
  | {
      kind: 'own';
      cents: number;
      retailCents: number;
      isFrom: boolean;
      price: string;
      retailNote: string;
    };

/** The card reads as the customer's own price only when the size it quotes is
 * one; beside it stands the lowest retail price. With one size unknown the
 * lowest is unknown too. */
export function cardPrice(variationIds: readonly string[], read: PriceRead): CardPrice {
  if (read === 'loading' || read === 'failed') return { kind: read };
  const prices = variationIds
    .map((variationId) => shownPrice(variationId, read))
    .filter((price) => price.kind === 'retail' || price.kind === 'own');
  const [first] = prices;
  if (!first || prices.length < variationIds.length) return { kind: 'failed' };
  const lowest = prices.reduce((low, price) => (price.cents < low.cents ? price : low), first);
  const own = lowestOf(prices.map((price) => price.cents));
  const shown = { cents: own.cents, isFrom: own.isFrom, price: own.text };
  if (lowest.kind === 'retail') return { kind: 'retail', ...shown };
  const retail = lowestOf(
    prices.map((price) => (price.kind === 'own' ? price.retailCents : price.cents)),
  );
  const retailNote = `Retail price ${retail.text}`;
  return { kind: 'own', ...shown, retailCents: retail.cents, retailNote };
}

function lowestOf(amounts: readonly number[]) {
  const cents = Math.min(...amounts);
  const isFrom = amounts.some((amount) => amount !== cents);
  return { cents, isFrom, text: `${isFrom ? 'from ' : ''}${formatUsdCents(cents)}` };
}
