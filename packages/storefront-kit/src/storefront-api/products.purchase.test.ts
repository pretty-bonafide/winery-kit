import { describe, expect, it, vi } from 'vitest';
import { fetchStorefrontProductBySlug } from './products';

/** `GET /products/2026-holiday-pack`'s `purchase`. */
const LIVE_HOLIDAY_PACK_PURCHASE = {
  kind: 'configured_bundle',
  basePriceCents: 13500,
  choiceGroups: [
    {
      id: 'pAlAtAaEuqy_ygL6M33ZP',
      name: 'Group 1',
      minUnits: 2,
      maxUnits: 2,
      candidateCap: null,
      candidates: [
        {
          candidateVariationId: 'Hb36agGFmOtTmUIHxvPnE',
          productId: 'LAEWDz-KhLN2jeZ_uwCdJ',
          productSlug: '2022-among-the-ranks',
          name: '2022 Among the Ranks',
          variationTitle: null,
          quantity: 1,
          upchargeCents: 0,
        },
        {
          candidateVariationId: 'n6gRxVJ2LalK8ZGEQ7Z41',
          productId: 'hF1a6CRym8o71gTuqw4kh',
          productSlug: '2022-center-of-attention',
          name: '2022 Center of Attention',
          variationTitle: null,
          quantity: 1,
          upchargeCents: 0,
        },
        {
          candidateVariationId: 'NArHapUncDijD8cwk3kiI',
          productId: 'G9Zwtsn8ZtI56FYx5djWQ',
          productSlug: '2022-hermosillo',
          name: '2022 Hermosillo',
          variationTitle: null,
          quantity: 1,
          upchargeCents: 0,
        },
        {
          candidateVariationId: 'Pd0YKTs3znEv1OM3dGo76',
          productId: 'tcVpRcd_e5x2X6GARiIh3',
          productSlug: '2022-rite-of-passage',
          name: '2022 Rite of Passage',
          variationTitle: null,
          quantity: 1,
          upchargeCents: 0,
        },
        {
          candidateVariationId: 'oG1v6jejjdpxEa9H5e4od',
          productId: 'AsIaZJk5cGZsKepQAwm7t',
          productSlug: '2023-center-of-attention-100-syrah',
          name: '2023 Center of Attention - 100% Syrah',
          variationTitle: null,
          quantity: 1,
          upchargeCents: 0,
        },
        {
          candidateVariationId: 'HYM-0nraEYxJtJQLLKJ3r',
          productId: 'WRl-eW3aZhal6TRMDICAq',
          productSlug: '2023-among-the-ranks',
          name: '2023 Among the Ranks',
          variationTitle: null,
          quantity: 1,
          upchargeCents: 0,
        },
        {
          candidateVariationId: 'JL_5CcXJF4jTN4wmEs5ku',
          productId: 'qumb2unwUjdkpYoifKeDd',
          productSlug: '2023-hermosillo',
          name: '2023 Hermosillo',
          variationTitle: null,
          quantity: 1,
          upchargeCents: 0,
        },
        {
          candidateVariationId: '6ewoWLdtQdgGtmaDxxj3C',
          productId: 'MuUmbcaYR2eF7qBxra5Mi',
          productSlug: '2023-rite-of-passage',
          name: '2023 Rite of Passage',
          variationTitle: null,
          quantity: 1,
          upchargeCents: 0,
        },
      ],
    },
  ],
  modifierGroups: [],
};

const CONFIG = { baseUrl: 'https://api.example.com/public/v1', publishableKey: 'pk_test' };

const PRODUCT = {
  id: 'q5Ij5wquNLCWPpOka5J42',
  slug: '2026-holiday-pack',
  name: '2026 Holiday Pack',
  imageUrl: null,
  variations: [{ id: 'VOWtRULCOoNGBE3s5rEWf', price: 13500, title: null }],
};

async function readWith(purchase: unknown) {
  const body = purchase === undefined ? PRODUCT : { ...PRODUCT, purchase };
  const fetcher = vi.fn(async () => new Response(JSON.stringify(body)));
  return fetchStorefrontProductBySlug('2026-holiday-pack', {
    ...CONFIG,
    fetcher: fetcher as unknown as typeof fetch,
  });
}

describe("the product read's purchase descriptor", () => {
  it('reads the live configured bundle in the kit shape', async () => {
    const product = await readWith(LIVE_HOLIDAY_PACK_PURCHASE);
    expect(product?.purchase).toMatchObject({ kind: 'configured-bundle', basePriceCents: 13500 });
    if (product?.purchase?.kind !== 'configured-bundle') throw new Error('not a configured bundle');
    const [group] = product.purchase.choiceGroups;
    expect(group).toMatchObject({ name: 'Group 1', minUnits: 2, maxUnits: 2, candidateCap: null });
    expect(group?.candidates).toHaveLength(8);
    expect(group?.candidates[0]).toEqual({
      candidateVariationId: 'Hb36agGFmOtTmUIHxvPnE',
      productId: 'LAEWDz-KhLN2jeZ_uwCdJ',
      productSlug: '2022-among-the-ranks',
      name: '2022 Among the Ranks',
      variationTitle: null,
      quantity: 1,
      upchargeCents: 0,
    });
  });

  it("reads paco's live gift card with the amounts it is sold for", async () => {
    const product = await readWith({
      kind: 'gift_card',
      amountsCents: [10000, 20000, 50000, 100000],
      recipientEmailRequired: true,
      messageMaxLength: 500,
    });
    expect(product?.purchase).toEqual({
      kind: 'gift-card',
      amountsCents: [10000, 20000, 50000, 100000],
      messageMaxLength: 500,
    });
  });

  it('reads a product, a fixed bundle and a product not sold here', async () => {
    expect((await readWith({ kind: 'product', modifierGroups: [] }))?.purchase).toEqual({
      kind: 'product',
    });
    expect(
      (
        await readWith({
          kind: 'fixed_bundle',
          components: [
            {
              componentVariationId: 'cv',
              componentProductId: 'cp',
              productName: '2024 Roussanne',
              variationTitle: null,
              quantity: 3,
            },
          ],
        })
      )?.purchase,
    ).toEqual({
      kind: 'fixed-bundle',
      components: [
        {
          componentVariationId: 'cv',
          componentProductId: 'cp',
          productName: '2024 Roussanne',
          variationTitle: null,
          quantity: 3,
        },
      ],
    });
    expect((await readWith({ kind: 'not_sold_here', cause: 'ticket' }))?.purchase).toEqual({
      kind: 'not-sold-here',
      cause: 'ticket',
    });
  });

  it('leaves purchase off when it is absent or unreadable, and keeps the product', async () => {
    const absent = await readWith(undefined);
    expect(absent?.slug).toBe('2026-holiday-pack');
    expect(absent).not.toHaveProperty('purchase');

    const unknownKind = await readWith({ kind: 'subscription' });
    expect(unknownKind?.slug).toBe('2026-holiday-pack');
    expect(unknownKind).not.toHaveProperty('purchase');

    const malformed = await readWith({ kind: 'gift_card', amountsCents: 'lots' });
    expect(malformed).not.toHaveProperty('purchase');
  });
});
