// Functional core: a gift-card amount a site offers (CMS content), checked
// against the amounts the product sells. An amount the product does not offer
// is refused, never swapped for a near one: the amount is the card's value.
import type { StorefrontGiftCardPurchase } from '../storefront-api/products.js';

export type GiftCardAmountResult =
  | { ok: true; amountCents: number }
  | {
      ok: false;
      refusal: { reason: 'amount-not-offered'; amountCents: number; amountsCents: number[] };
    };

/** Whether `amountCents` is one of the gift card's `purchase.amountsCents`. */
export function checkGiftCardAmount(
  purchase: StorefrontGiftCardPurchase,
  amountCents: number,
): GiftCardAmountResult {
  if (purchase.amountsCents.includes(amountCents)) return { ok: true, amountCents };
  return {
    ok: false,
    refusal: {
      reason: 'amount-not-offered',
      amountCents,
      amountsCents: [...purchase.amountsCents],
    },
  };
}
