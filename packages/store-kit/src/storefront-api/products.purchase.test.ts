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

  it('reads amounts, prices and counts the spec types as numbers, whole or not', async () => {
    expect(
      (await readWith({ kind: 'gift_card', amountsCents: [2500, 5000.5], messageMaxLength: 200 }))
        ?.purchase,
    ).toEqual({
      kind: 'gift-card',
      amountsCents: [2500, 5000.5],
      messageMaxLength: 200,
    });
    const bundle = await readWith({
      ...LIVE_HOLIDAY_PACK_PURCHASE,
      basePriceCents: 13500.5,
      choiceGroups: LIVE_HOLIDAY_PACK_PURCHASE.choiceGroups.map((group) => ({
        ...group,
        candidates: group.candidates.map((candidate) => ({
          ...candidate,
          quantity: 1.5,
          upchargeCents: 99.5,
        })),
      })),
    });
    expect(bundle?.purchase).toMatchObject({ kind: 'configured-bundle', basePriceCents: 13500.5 });
    expect(
      (
        await readWith({
          kind: 'fixed_bundle',
          components: [
            {
              componentVariationId: 'cv',
              componentProductId: 'cp',
              productName: 'Wine',
              variationTitle: null,
              quantity: 2.5,
            },
          ],
        })
      )?.purchase,
    ).toMatchObject({ kind: 'fixed-bundle' });
  });

  it('reads a product that needs a modifier the cart add cannot send as not sold here', async () => {
    expect(
      (await readWith({ kind: 'not_sold_here', cause: 'requires_modifiers' }))?.purchase,
    ).toEqual({ kind: 'not-sold-here', cause: 'requires_modifiers' });
  });

  it('reads a cause it does not know as not sold here, with what the platform said', async () => {
    expect(
      (await readWith({ kind: 'not_sold_here', cause: 'sold_out_forever' }))?.purchase,
    ).toEqual({
      kind: 'not-sold-here',
      cause: 'unrecognized',
      platform: { kind: 'not_sold_here', cause: 'sold_out_forever' },
    });
    expect((await readWith({ kind: 'not_sold_here' }))?.purchase).toEqual({
      kind: 'not-sold-here',
      cause: 'unrecognized',
      platform: { kind: 'not_sold_here', cause: null },
    });
  });

  it('leaves purchase off when it is absent, and keeps the product', async () => {
    const absent = await readWith(undefined);
    expect(absent?.slug).toBe('2026-holiday-pack');
    expect(absent).not.toHaveProperty('purchase');
  });

  it('fails closed on a descriptor it cannot read: not sold here, never an ordinary add', async () => {
    const unknownKind = await readWith({ kind: 'subscription' });
    expect(unknownKind?.slug).toBe('2026-holiday-pack');
    expect(unknownKind?.purchase).toEqual({
      kind: 'not-sold-here',
      cause: 'unrecognized',
      platform: { kind: 'subscription', cause: null },
    });

    const malformedCard = await readWith({ kind: 'gift_card', amountsCents: 'lots' });
    expect(malformedCard?.purchase).toEqual({
      kind: 'not-sold-here',
      cause: 'unrecognized',
      platform: { kind: 'gift_card', cause: null },
    });

    const malformedBundle = await readWith({ kind: 'configured_bundle', basePriceCents: 100 });
    expect(malformedBundle?.purchase).toMatchObject({
      kind: 'not-sold-here',
      cause: 'unrecognized',
    });

    for (const unreadable of [null, 'product', ['product'], {}]) {
      expect((await readWith(unreadable))?.purchase).toEqual({
        kind: 'not-sold-here',
        cause: 'unrecognized',
        platform: { kind: null, cause: null },
      });
    }
  });

  it('keeps a fixed bundle it cannot read an ordinary add, as the platform adds it', async () => {
    const product = await readWith({ kind: 'fixed_bundle', components: 'six wines' });
    expect(product?.slug).toBe('2026-holiday-pack');
    expect(product).not.toHaveProperty('purchase');
  });
});
