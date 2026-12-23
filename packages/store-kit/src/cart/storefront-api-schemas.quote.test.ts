import { describe, expect, it } from 'vitest';
import {
  normalizeStorefrontQuotePromotions,
  storefrontQuoteTotals,
} from './storefront-api-schemas';

// The POST /checkout/quote wire shape: `calculation.appliedPromotions` carries
// each promotion's amount, `promotionDisplay` its customer-facing name.
const quote = {
  drafts: [
    {
      calculation: {
        subtotal: 10400,
        totalDiscount: 1560,
        appliedPromotions: [
          {
            promotion: {
              id: 'promo_spring',
              name: 'Spring Sale',
              description: 'Save on the spring release',
            },
            discountAmount: 1560,
          },
          {
            promotion: {
              id: 'promo_ship',
              name: 'Free ground shipping',
              description: 'Ground shipping on us',
            },
            discountAmount: 0,
          },
        ],
        promotionDisplay: {
          progress: [
            {
              promotionId: 'promo_six',
              message: 'Add 2 more bottles to save 10%',
              percentComplete: 66,
              hasFreeShipping: false,
            },
          ],
          appliedPromotions: [
            {
              id: 'promo_spring',
              name: 'Spring Sale',
              description: 'Save on the spring release',
              hasFreeShipping: false,
            },
            {
              id: 'promo_ship',
              name: 'Free ground shipping',
              description: 'Ground shipping on us',
              hasFreeShipping: true,
            },
          ],
        },
      },
      items: [],
    },
  ],
  combined: { itemCount: 2 },
};

describe('normalizeStorefrontQuotePromotions', () => {
  it('carries a money-off promotion amount as savings and leaves a free-shipping perk without one', () => {
    expect(normalizeStorefrontQuotePromotions(quote)).toEqual([
      {
        id: 'promo_six',
        title: 'Promotion',
        applied: false,
        nudge: 'Add 2 more bottles to save 10%',
        progress: 0.66,
      },
      {
        id: 'promo_spring',
        title: 'Spring Sale',
        applied: true,
        savings: 1560,
      },
      { id: 'promo_ship', title: 'Free ground shipping', applied: true },
    ]);
  });
});

describe('storefrontQuoteTotals', () => {
  const [draft] = quote.drafts;
  const having = (calculation: object) => ({
    drafts: [{ ...draft, calculation: { ...draft.calculation, ...calculation } }],
  });

  it("reads the quote's subtotal before promotions and what they take off", () => {
    expect(storefrontQuoteTotals(quote)).toEqual({ subtotal: 10400, savings: 1560 });
  });

  it('gives no amounts, and still the promotions, when the quote lacks one of the pair', () => {
    for (const part of [{ subtotal: undefined }, { totalDiscount: null }]) {
      expect(storefrontQuoteTotals(having(part))).toBeUndefined();
      expect(normalizeStorefrontQuotePromotions(having(part))).toHaveLength(3);
    }
    expect(storefrontQuoteTotals({ drafts: [] })).toBeUndefined();
  });
});
