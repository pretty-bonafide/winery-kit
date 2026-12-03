import { describe, expect, it } from 'vitest';
import type { CartSnapshot } from './cart-types';
import { applyAddItem } from './optimistic';

const now = () => '2026-12-01T00:00:00.000Z';
const EMPTY: CartSnapshot = {
  id: 'c',
  currency: 'USD',
  itemCount: 0,
  subtotal: 0,
  checkoutUrl: '',
  lines: [],
  updatedAt: now(),
};

const WINE = {
  productId: 'cab-2022',
  purchaseOptionId: 'var_750',
  quantity: 1,
  display: { title: 'Cabernet 2022', unitPrice: 4800 },
};

describe('applyAddItem for a fixed bundle', () => {
  it("captions the new line with the add's wines at once", () => {
    const next = applyAddItem(
      EMPTY,
      {
        productId: 'holiday-sixer',
        purchaseOptionId: 'var_sixer',
        quantity: 1,
        display: {
          title: 'Holiday Sixer',
          unitPrice: 17100,
          components: [
            { title: '2022 Estate Red', quantity: 3 },
            { title: '2023 Estate White', quantity: 3 },
          ],
        },
      },
      { now },
    );
    expect(next.lines).toEqual([
      {
        id: 'opt:purchaseOption:var_sixer',
        productId: 'holiday-sixer',
        purchaseOptionId: 'var_sixer',
        variantId: undefined,
        sku: undefined,
        title: 'Holiday Sixer',
        quantity: 1,
        unitPrice: 17100,
        imageUrl: undefined,
        components: [
          { title: '2022 Estate Red', quantity: 3 },
          { title: '2023 Estate White', quantity: 3 },
        ],
      },
    ]);
  });

  it('adds a plain product line with no components key, as before', () => {
    const [line] = applyAddItem(EMPTY, WINE, { now }).lines;
    expect(line).not.toHaveProperty('components');
    expect(Object.keys(line ?? {})).toEqual([
      'id',
      'productId',
      'purchaseOptionId',
      'variantId',
      'sku',
      'title',
      'quantity',
      'unitPrice',
      'imageUrl',
    ]);
  });
});
