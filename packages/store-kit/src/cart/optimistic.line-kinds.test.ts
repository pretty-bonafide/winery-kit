import { describe, expect, it } from 'vitest';
import type { CartAddInput, CartLine, CartSnapshot } from './cart-types';
import {
  applyAddItem,
  bundleConfigurationKey,
  optimisticAddLineId,
  sameCartLineForAdd,
} from './optimistic';

const now = () => '2026-12-01T00:00:00.000Z';

function cart(lines: CartLine[]): CartSnapshot {
  return {
    id: 'c',
    currency: 'USD',
    itemCount: 0,
    subtotal: 0,
    checkoutUrl: '',
    lines,
    updatedAt: now(),
  };
}

const GIFT: CartAddInput = {
  kind: 'gift-card',
  productId: 'gift-product',
  productSlug: 'gift-card',
  amountCents: 5000,
  recipientEmail: 'jo@example.com',
  display: { title: 'Paco Gift Card' },
};

const PACK: CartAddInput = {
  kind: 'configured-bundle',
  productVariationId: 'pack',
  productSlug: '2026-holiday-pack',
  choices: [
    { candidateVariationId: 'b', units: 1 },
    { candidateVariationId: 'a', units: 1 },
  ],
  expectedUnitPriceCents: 13500,
  display: {
    title: '2026 Holiday Pack',
    components: [
      { title: 'A', quantity: 1 },
      { title: 'B', quantity: 1 },
    ],
  },
};

describe('bundleConfigurationKey', () => {
  it('is the same whatever order the wines were picked in, and sums repeats', () => {
    expect(
      bundleConfigurationKey('pack', { choices: [{ candidateVariationId: 'a', units: 2 }] }),
    ).toBe(
      bundleConfigurationKey('pack', {
        choices: [
          { candidateVariationId: 'a', units: 1 },
          { candidateVariationId: 'a', units: 1 },
        ],
      }),
    );
    expect(
      bundleConfigurationKey('pack', {
        choices: [
          { candidateVariationId: 'b', units: 1 },
          { candidateVariationId: 'a', units: 1 },
        ],
        modifierIds: [],
      }),
    ).toBe('pack|ax1,bx1|');
  });
});

describe('applyAddItem for gift cards', () => {
  it('starts a new remove-only line for every card, never merging', () => {
    const first = applyAddItem(cart([]), GIFT, { now, lineId: optimisticAddLineId(GIFT, '1') });
    const second = applyAddItem(first, GIFT, { now, lineId: optimisticAddLineId(GIFT, '2') });

    expect(second.lines.map((line) => line.id)).toEqual(['opt:giftCard:1', 'opt:giftCard:2']);
    expect(second.lines[0]).toEqual({
      id: 'opt:giftCard:1',
      productId: 'gift-card',
      title: 'Paco Gift Card',
      quantity: 1,
      unitPrice: 5000,
      imageUrl: undefined,
      giftCard: { amountCents: 5000, recipientEmail: 'jo@example.com' },
      quantityFixed: true,
    });
    expect(second.subtotal).toBe(10000);
    expect(second.itemCount).toBe(2);
  });
});

describe('applyAddItem for configured bundles', () => {
  it('starts a line captioned with the chosen wines at the shown price', () => {
    const next = applyAddItem(cart([]), PACK, { now });
    expect(next.lines).toEqual([
      expect.objectContaining({
        id: 'opt:bundle:pack|ax1,bx1|',
        productId: '2026-holiday-pack',
        purchaseOptionId: 'pack',
        quantity: 1,
        unitPrice: 13500,
        components: [
          { title: 'A', quantity: 1 },
          { title: 'B', quantity: 1 },
        ],
        configuration: {
          choices: [
            { candidateVariationId: 'b', units: 1 },
            { candidateVariationId: 'a', units: 1 },
          ],
          modifierIds: [],
        },
      }),
    ]);
  });

  it('joins the line with the same choice, and starts another for a different one', () => {
    const once = applyAddItem(cart([]), PACK, { now });
    const same = applyAddItem(
      once,
      {
        ...PACK,
        choices: [
          { candidateVariationId: 'a', units: 1 },
          { candidateVariationId: 'b', units: 1 },
        ],
      } as CartAddInput,
      { now },
    );
    expect(same.lines).toHaveLength(1);
    expect(same.lines[0]?.quantity).toBe(2);

    const other = applyAddItem(
      once,
      { ...PACK, choices: [{ candidateVariationId: 'a', units: 2 }] } as CartAddInput,
      { now },
    );
    expect(other.lines).toHaveLength(2);
  });
});

describe('sameCartLineForAdd', () => {
  const productLine: CartLine = {
    id: 'l1',
    productId: 'pack-slug',
    purchaseOptionId: 'pack',
    title: 'Pack',
    quantity: 1,
    unitPrice: 1,
  };

  it('never joins a product add to a configured bundle or a gift card', () => {
    const configured = { ...productLine, configuration: { choices: [], modifierIds: [] } };
    const gift = { ...productLine, giftCard: { amountCents: 1 } };
    const add: CartAddInput = { productId: 'pack-slug', purchaseOptionId: 'pack' };
    expect(sameCartLineForAdd(productLine, add)).toBe(true);
    expect(sameCartLineForAdd(configured, add)).toBe(false);
    expect(sameCartLineForAdd(gift, add)).toBe(false);
  });

  it('never joins a configured add to a line whose choice could not be read', () => {
    const unread = { ...productLine, configuration: { choices: [], modifierIds: [] } };
    expect(sameCartLineForAdd(unread, PACK)).toBe(false);
    expect(sameCartLineForAdd(productLine, PACK)).toBe(false);
  });

  it('never joins a gift card add to anything', () => {
    const gift = { ...productLine, giftCard: { amountCents: 5000 } };
    expect(sameCartLineForAdd(gift, GIFT)).toBe(false);
  });
});
