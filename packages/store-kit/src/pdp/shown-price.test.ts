import { describe, expect, it } from 'vitest';
import { parsePurchaseContextResponse } from '../storefront-api/customer-context.js';
import { cardPrice, type PriceRead, type SizePricing, shownPrice } from './shown-price.js';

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
      { kind: 'own', cents: 4000, retailCents: 4800 },
    ],
    [
      'a price of her own above retail',
      answer({ basePrice: 5500, basePriceKind: 'custom', customerPrice: 5500 }),
      { kind: 'own', cents: 5500, retailCents: 4800 },
    ],
    [
      'a price of her own with a promotion: the price before it, and what it takes off',
      answer({
        basePrice: 4000,
        basePriceKind: 'custom',
        customerPrice: 3200,
        appliedPromotions: [{ id: 'p', name: 'Harvest sale' }],
      }),
      {
        kind: 'own',
        cents: 4000,
        retailCents: 4800,
        promotion: { name: 'Harvest sale', offCents: 800, payCents: 3200 },
      },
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

describe('cardPrice: the lowest price, as in the drawings (rows 8 and 10)', () => {
  const size = (variationId: string, retailPrice: number, own?: number): SizePricing => ({
    variationId,
    retailPrice,
    ...(own === undefined ? {} : { basePrice: own, basePriceKind: 'custom' }),
  });
  const failed = { kind: 'failed' };

  it.each<[string, PriceRead, object]>([
    ['a read under way', 'loading', { kind: 'loading' }],
    ['a failed read', 'failed', failed],
    [
      'one size',
      [size('a', 4800, 4000)],
      { kind: 'own', cents: 4000, retailCents: 4800, isFrom: false },
    ],
    [
      'one size without an own price',
      [size('a', 4800)],
      { kind: 'retail', cents: 4800, isFrom: false },
    ],
    [
      'sizes with other prices: "from", beside the lowest retail price',
      [size('a', 9600, 8000), size('b', 4800, 4000)],
      { kind: 'own', cents: 4000, retailCents: 4800, isFrom: true },
    ],
    [
      'the lowest retail price can be another size’s',
      [size('a', 4800, 4000), size('b', 4500)],
      { kind: 'own', cents: 4000, retailCents: 4500, isFrom: true },
    ],
    [
      'an own price that is not the lowest: the card is plain retail',
      [size('a', 3600), size('b', 4800, 4000)],
      { kind: 'retail', cents: 3600, isFrom: true },
    ],
    [
      'sizes at one price',
      [size('a', 4800), size('b', 4800)],
      { kind: 'retail', cents: 4800, isFrom: false },
    ],
    [
      'an own price that brings the sizes together',
      [size('a', 4800, 4500), size('b', 4500)],
      { kind: 'own', cents: 4500, retailCents: 4500, isFrom: false },
    ],
  ])('%s', (_name, read, shown) => {
    const ids = typeof read === 'string' ? ['a'] : read.map((each) => each.variationId);
    expect(cardPrice(ids, read)).toMatchObject(shown);
  });

  it('gives the texts, each amount with "from" where the sizes differ in it', () => {
    const [bottle, magnum] = [size('a', 4800, 4000), size('b', 9600)];
    const texts = { price: '$40', retailNote: 'Retail price $48' };
    expect(cardPrice(['a'], [bottle])).toMatchObject(texts);
    const from = { price: 'from $40', retailNote: 'Retail price from $48' };
    expect(cardPrice(['a', 'b'], [bottle, magnum])).toMatchObject(from);
    expect(cardPrice(['b'], [magnum])).toMatchObject({ price: '$96' });
    const samePrice = [size('a', 4800, 4000), size('b', 9600, 4000)];
    const retailFrom = { price: '$40', retailNote: 'Retail price from $48' };
    expect(cardPrice(['a', 'b'], samePrice)).toMatchObject(retailFrom);
  });

  it('a size that is missing from the answer leaves the lowest unknown', () => {
    expect(cardPrice(['a', 'b'], [size('a', 4800, 4000)])).toEqual(failed);
    expect(cardPrice([], [])).toEqual(failed);
  });
});
