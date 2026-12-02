import { describe, expect, it } from 'vitest';
import type { StorefrontGiftCardPurchase } from '../storefront-api/products';
import { checkGiftCardAmount } from './gift-card-amount';

// Paco's gift card as the live product read describes it (2026-12-01).
const GIFT_CARD: StorefrontGiftCardPurchase = {
  kind: 'gift-card',
  amountsCents: [10000, 20000, 50000, 100000],
  messageMaxLength: 500,
};

describe('checkGiftCardAmount', () => {
  it('accepts an amount the gift card offers', () => {
    expect(checkGiftCardAmount(GIFT_CARD, 20000)).toEqual({ ok: true, amountCents: 20000 });
  });

  it('refuses an amount it does not offer, never swapping in a near one', () => {
    expect(checkGiftCardAmount(GIFT_CARD, 7500)).toEqual({
      ok: false,
      refusal: {
        reason: 'amount-not-offered',
        amountCents: 7500,
        amountsCents: [10000, 20000, 50000, 100000],
      },
    });
  });

  it('refuses every amount when the card offers none', () => {
    expect(checkGiftCardAmount({ ...GIFT_CARD, amountsCents: [] }, 5000).ok).toBe(false);
  });
});
