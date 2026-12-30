// Functional core for the cart's order-promotion quote (`POST /checkout/quote`).
//
// Promotions are only visible inside the open cart sheet, so the quote is
// fetched lazily: never on page boot, never for an empty cart, never while
// local writes are still settling (the server cart would not match the displayed
// one). It is asked together with the cart and shown with it. The cart store (the
// shell) feeds in the facts and acts on the decision.

import type { CartPromotionView } from './cart-types.js';

export interface PromotionQuoteFacts {
  /** The configured adapter can quote promotions on demand (`getPromotions`). */
  canQuote: boolean;
  isSidebarOpen: boolean;
  /** Displayed lines the server cart has. */
  lineCount: number;
  /** The displayed cart currently shows at least one promotion. */
  hasPromotions: boolean;
  /** No local cart write is queued, debounced, or in flight. */
  outboxIdle: boolean;
  /** Bumped on every change to the displayed cart's contents. */
  cartGeneration: number;
  /** Generation the displayed promotions were quoted for, or null if none. */
  quotedGeneration: number | null;
}

export type PromotionQuoteDecision = 'quote' | 'clear' | 'skip';

export function decidePromotionQuote(facts: PromotionQuoteFacts): PromotionQuoteDecision {
  if (!facts.canQuote) return 'skip';
  // An empty cart has nothing to promote: drop any stale nudge, never quote.
  if (facts.lineCount === 0) return facts.hasPromotions ? 'clear' : 'skip';
  // Closed sheet: no quote. Promotions quoted for an older cart are dropped
  // now, while nobody sees it, so reopening never flashes a stale nudge.
  if (!facts.isSidebarOpen) {
    return facts.hasPromotions && facts.quotedGeneration !== facts.cartGeneration
      ? 'clear'
      : 'skip';
  }
  if (!facts.outboxIdle) return 'skip';
  return facts.quotedGeneration === facts.cartGeneration ? 'skip' : 'quote';
}

/** A saving is an amount quoted for one cart's contents. When the contents
 * change, promotions keep their names and nudges but lose their amounts until
 * a quote for the new contents lands. The same array comes back when none
 * carries an amount. */
export function withoutQuotedSavings(promotions: CartPromotionView[]): CartPromotionView[] {
  if (!promotions.some((promotion) => promotion.savings !== undefined)) return promotions;
  return promotions.map(({ savings: _savings, ...promotion }) => promotion);
}
