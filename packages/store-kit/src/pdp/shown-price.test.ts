import { describe, expect, it } from 'vitest';
import { parsePurchaseContextResponse } from '../storefront-api/customer-context.js';
import { type PriceRead, shownPrice } from './shown-price.js';

/** The store's answer for one size at retail $48, as it comes over the wire. */
function answer(fields: object = {}): PriceRead {
  const entry = {
    variationId: 'var-1',
    retailPrice: 4800,
    customerPrice: 4800,
    savings: null,
    appliedPromotions: [],
    ...fields,
  };
  const body = { pricing: [entry], availability: [], memberships: [] };
  return parsePurchaseContextResponse(body)?.pricing ?? 'failed';
}

describe('shownPrice', () => {
  it.each<[string, PriceRead, object]>([
    ['a read under way', 'loading', { kind: 'loading' }],
    ['a failed read', 'failed', { kind: 'failed' }],
    ['an answer without the size', answer({ variationId: 'other' }), { kind: 'failed' }],
    ['a row without the new fields', answer(), { kind: 'retail', cents: 4800 }],
    [
      'a row at retail',
      answer({ basePrice: 4800, basePriceKind: 'retail' }),
      { kind: 'retail', cents: 4800 },
    ],
    [
      'a price of her own',
      answer({ basePrice: 4000, basePriceKind: 'custom', customerPrice: 4000 }),
      { kind: 'own', cents: 4000 },
    ],
    [
      'a price of her own above retail',
      answer({ basePrice: 5500, basePriceKind: 'custom', customerPrice: 5500 }),
      { kind: 'own', cents: 5500 },
    ],
    [
      'a price of her own with a promotion: the price before it',
      answer({ basePrice: 4000, basePriceKind: 'custom', customerPrice: 3200 }),
      { kind: 'own', cents: 4000 },
    ],
    [
      'retail with a promotion: the price before it',
      answer({ customerPrice: 3840 }),
      { kind: 'retail', cents: 4800 },
    ],
    [
      'a price of her own that the row does not name',
      answer({ basePriceKind: 'custom' }),
      { kind: 'failed' },
    ],
  ])('%s', (_name, read, shown) => {
    expect(shownPrice('var-1', read)).toEqual(shown);
  });
});
