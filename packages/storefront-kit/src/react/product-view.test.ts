import { describe, expect, it } from 'vitest';
import { cardProductView, panelProductView, productViewToEmit } from './product-view.js';

const SEED = { slug: 'cab-2022', title: 'Cabernet 2022' };

describe('panelProductView', () => {
  it('is null while the product read is pending', () => {
    expect(panelProductView({ resolution: null, cartSeed: SEED })).toBeNull();
  });

  it('reports the resolved storefront slug and unit price on surface page', () => {
    expect(
      panelProductView({
        resolution: {
          variations: [],
          cartProduct: { productId: 'cabernet-2022', display: { unitPrice: 5200 } },
        },
        slug: 'cab-2022',
        cartSeed: SEED,
      }),
    ).toEqual({
      type: 'product_viewed',
      surface: 'page',
      productSlug: 'cabernet-2022',
      productName: 'Cabernet 2022',
      priceCents: 5200,
    });
  });

  it('falls back to the CMS join key for an unsellable product', () => {
    expect(
      panelProductView({ resolution: { variations: [], cartProduct: null }, cartSeed: SEED }),
    ).toMatchObject({ productSlug: 'cab-2022', priceCents: undefined });
  });

  it('is null with no slug to report', () => {
    expect(
      panelProductView({
        resolution: { variations: [], cartProduct: null },
        cartSeed: { title: 'Cabernet 2022' },
      }),
    ).toBeNull();
  });
});

describe('cardProductView', () => {
  it('is null until the input resolves', () => {
    expect(cardProductView(null)).toBeNull();
    expect(cardProductView(undefined)).toBeNull();
    expect(cardProductView({ productId: '' })).toBeNull();
  });

  it('reports the input product id, title and unit price on surface card', () => {
    expect(
      cardProductView({
        productId: 'cab-2022',
        purchaseOptionId: 'var-750',
        display: { title: 'Cabernet 2022', unitPrice: 4500 },
      }),
    ).toEqual({
      type: 'product_viewed',
      surface: 'card',
      productSlug: 'cab-2022',
      productName: 'Cabernet 2022',
      priceCents: 4500,
    });
  });
});

describe('productViewToEmit', () => {
  const view = cardProductView({ productId: 'cab-2022' });

  it('emits a resolved view once it has been seen', () => {
    expect(productViewToEmit({ view, seen: true, emitted: false })).toBe(view);
  });

  it('holds back an unseen, unresolved or already-emitted view', () => {
    expect(productViewToEmit({ view, seen: false, emitted: false })).toBeNull();
    expect(productViewToEmit({ view: null, seen: true, emitted: false })).toBeNull();
    expect(productViewToEmit({ view, seen: true, emitted: true })).toBeNull();
  });
});

describe('cardProductView for gift cards and configured bundles', () => {
  it('reports a gift card by its slug at its amount', () => {
    expect(
      cardProductView({
        kind: 'gift-card',
        productId: 'prod_gift',
        productSlug: 'gift-card',
        amountCents: 10000,
        recipientEmail: 'a@b.co',
        display: { title: 'Gift Card' },
      }),
    ).toEqual({
      type: 'product_viewed',
      surface: 'card',
      productSlug: 'gift-card',
      productName: 'Gift Card',
      priceCents: 10000,
    });
  });

  it('reports a configured bundle at its shown price, else the expected one', () => {
    const pack = {
      kind: 'configured-bundle' as const,
      productVariationId: 'var_pack',
      productSlug: '2026-holiday-pack',
      choices: [],
      expectedUnitPriceCents: 13500,
    };
    expect(cardProductView(pack)).toMatchObject({
      productSlug: '2026-holiday-pack',
      priceCents: 13500,
    });
    expect(cardProductView({ ...pack, display: { unitPrice: 12000 } })?.priceCents).toBe(12000);
  });

  it('reports nothing without a slug', () => {
    expect(
      cardProductView({
        kind: 'gift-card',
        productId: 'p',
        amountCents: 1,
        recipientEmail: 'a@b.co',
      }),
    ).toBeNull();
    expect(
      cardProductView({ kind: 'configured-bundle', productVariationId: 'v', choices: [] }),
    ).toBeNull();
  });
});

describe('views of a product read with no cart input', () => {
  it('a panel reports the read slug and its view price', () => {
    expect(
      panelProductView({
        resolution: {
          variations: [],
          cartProduct: null,
          viewedProduct: {
            productSlug: '2026-holiday-pack',
            productName: 'Pick a Pair',
            priceCents: 13500,
          },
        },
        slug: 'holiday-pack-cms',
        cartSeed: SEED,
      }),
    ).toEqual({
      type: 'product_viewed',
      surface: 'page',
      productSlug: '2026-holiday-pack',
      productName: 'Cabernet 2022',
      priceCents: 13500,
    });
  });

  it("a panel's cart input still decides when there is one", () => {
    const view = panelProductView({
      resolution: {
        variations: [],
        cartProduct: { productId: 'cabernet-2022', display: { unitPrice: 5200 } },
        viewedProduct: { productSlug: 'other', productName: 'Other', priceCents: 1 },
      },
      cartSeed: SEED,
    });
    expect(view).toMatchObject({ productSlug: 'cabernet-2022', priceCents: 5200 });
  });

  it('a card with no input reports its viewed product', () => {
    expect(cardProductView(null, { productSlug: 'gift-card', productName: 'Gift Card' })).toEqual({
      type: 'product_viewed',
      surface: 'card',
      productSlug: 'gift-card',
      productName: 'Gift Card',
      priceCents: undefined,
    });
    expect(cardProductView(null)).toBeNull();
  });
});

describe('view names', () => {
  it("a gift-card or configured-bundle panel reports the store's name, as its add does", () => {
    const view = panelProductView({
      resolution: {
        variations: [],
        cartProduct: null,
        purchase: { kind: 'configured-bundle', basePriceCents: 13500, choiceGroups: [] },
        viewedProduct: {
          productSlug: '2026-holiday-pack',
          productName: '2026 Holiday Pack',
          priceCents: 13500,
        },
      },
      cartSeed: { slug: '2026-holiday-pack', title: 'Pick a Pair' },
    });
    expect(view?.productName).toBe('2026 Holiday Pack');
  });

  it('a product not sold here keeps the CMS title', () => {
    const view = panelProductView({
      resolution: {
        variations: [],
        cartProduct: null,
        purchase: { kind: 'not-sold-here', cause: 'ticket' },
        viewedProduct: { productSlug: 'harvest-dinner', productName: 'Harvest Dinner' },
      },
      cartSeed: { slug: 'harvest-dinner', title: 'Harvest Dinner (CMS)' },
    });
    expect(view?.productName).toBe('Harvest Dinner (CMS)');
  });

  it('never reports a blank name', () => {
    const panel = panelProductView({
      resolution: { variations: [], cartProduct: { productId: 'cab', display: { title: '' } } },
      cartSeed: { slug: 'cab', title: '' },
    });
    expect(panel).not.toHaveProperty('productName');
    expect(cardProductView({ productId: 'cab', display: { title: ' ' } })).not.toHaveProperty(
      'productName',
    );
  });
});
