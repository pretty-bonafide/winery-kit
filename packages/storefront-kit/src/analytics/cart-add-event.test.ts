import { describe, expect, it } from 'vitest';
import { productAddedToCartEvent } from './cart-add-event';

describe('productAddedToCartEvent', () => {
  it('reports a product add by its slug, price and quantity', () => {
    expect(
      productAddedToCartEvent({
        productId: 'cab-2022',
        purchaseOptionId: 'var_750',
        quantity: 2,
        display: { title: 'Cabernet 2022', unitPrice: 4500 },
      }),
    ).toEqual({
      type: 'product_added_to_cart',
      productSlug: 'cab-2022',
      productName: 'Cabernet 2022',
      priceCents: 4500,
      quantity: 2,
    });
    expect(productAddedToCartEvent({ productId: 'cab-2022' })).toMatchObject({ quantity: 1 });
  });

  it('reports a gift card at its amount, one card', () => {
    expect(
      productAddedToCartEvent({
        kind: 'gift-card',
        productId: 'prod_gift',
        productSlug: 'gift-card',
        amountCents: 10000,
        recipientEmail: 'a@b.co',
        display: { title: 'Paco Gift Card' },
      }),
    ).toEqual({
      type: 'product_added_to_cart',
      productSlug: 'gift-card',
      productName: 'Paco Gift Card',
      priceCents: 10000,
      quantity: 1,
    });
  });

  it('reports a configured bundle at its shown price, else the expected one', () => {
    const pack = {
      kind: 'configured-bundle' as const,
      productVariationId: 'var_pack',
      productSlug: '2026-holiday-pack',
      choices: [{ candidateVariationId: 'a', units: 2 }],
      expectedUnitPriceCents: 13500,
    };
    expect(productAddedToCartEvent(pack)).toEqual({
      type: 'product_added_to_cart',
      productSlug: '2026-holiday-pack',
      productName: undefined,
      priceCents: 13500,
      quantity: 1,
    });
    expect(
      productAddedToCartEvent({
        ...pack,
        quantity: 2,
        display: { title: 'Pair', unitPrice: 12000 },
      }),
    ).toMatchObject({ productName: 'Pair', priceCents: 12000, quantity: 2 });
  });

  it('reports nothing for a gift card or bundle without a slug', () => {
    expect(
      productAddedToCartEvent({
        kind: 'gift-card',
        productId: 'prod_gift',
        amountCents: 10000,
        recipientEmail: 'a@b.co',
      }),
    ).toBeNull();
    expect(
      productAddedToCartEvent({ kind: 'configured-bundle', productVariationId: 'v', choices: [] }),
    ).toBeNull();
  });
});
