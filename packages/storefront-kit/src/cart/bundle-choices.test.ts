import { describe, expect, it } from 'vitest';
import type { StorefrontConfiguredBundlePurchase } from '../storefront-api/products';
import { resolveBundleChoices } from './bundle-choices';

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

// The live descriptor, in the kit's shape (`fetchStorefrontProductBySlug`).
const HOLIDAY_PACK: StorefrontConfiguredBundlePurchase = {
  kind: 'configured-bundle',
  basePriceCents: LIVE_HOLIDAY_PACK_PURCHASE.basePriceCents,
  choiceGroups: LIVE_HOLIDAY_PACK_PURCHASE.choiceGroups,
};

const GROUPED: StorefrontConfiguredBundlePurchase = {
  kind: 'configured-bundle',
  basePriceCents: 10000,
  choiceGroups: [
    {
      id: 'reds',
      name: 'Reds',
      minUnits: 1,
      maxUnits: 3,
      candidateCap: 2,
      candidates: [
        candidate('syrah-750', 'syrah', 0),
        candidate('grenache-750', 'grenache', 500),
        candidate('cab-750', 'cab', 0),
        candidate('cab-1500', 'cab', 2000),
      ],
    },
    {
      id: 'whites',
      name: 'Whites',
      minUnits: 0,
      maxUnits: 2,
      candidateCap: null,
      candidates: [
        candidate('roussanne-750', 'roussanne', 250),
        candidate('syrah-again', 'rose', 0),
      ],
    },
  ],
};

function candidate(candidateVariationId: string, productSlug: string, upchargeCents: number) {
  return {
    candidateVariationId,
    productId: `product-${productSlug}`,
    productSlug,
    name: productSlug,
    variationTitle: null,
    quantity: 1,
    upchargeCents,
  };
}

describe('resolveBundleChoices', () => {
  it("turns paco's two picks into the holiday pack's choices at its base price", () => {
    expect(
      resolveBundleChoices(HOLIDAY_PACK, [
        { productSlug: '2023-among-the-ranks', units: 1 },
        { productSlug: '2023-hermosillo', units: 1 },
      ]),
    ).toEqual({
      ok: true,
      choices: [
        { candidateVariationId: 'HYM-0nraEYxJtJQLLKJ3r', units: 1 },
        { candidateVariationId: 'JL_5CcXJF4jTN4wmEs5ku', units: 1 },
      ],
      expectedUnitPriceCents: 13500,
    });
  });

  it('adds up picks of the same wine', () => {
    expect(
      resolveBundleChoices(HOLIDAY_PACK, [
        { productSlug: '2023-hermosillo', units: 1 },
        { productSlug: '2023-hermosillo', units: 1 },
      ]),
    ).toMatchObject({
      ok: true,
      choices: [{ candidateVariationId: 'JL_5CcXJF4jTN4wmEs5ku', units: 2 }],
    });
  });

  it('adds each chosen upcharge times its units to the price', () => {
    expect(
      resolveBundleChoices(GROUPED, [
        { productSlug: 'grenache', units: 2 },
        { productSlug: 'roussanne', units: 2 },
      ]),
    ).toMatchObject({ ok: true, expectedUnitPriceCents: 10000 + 500 * 2 + 250 * 2 });
  });

  it('refuses no picks', () => {
    expect(resolveBundleChoices(HOLIDAY_PACK, [])).toEqual({
      ok: false,
      refusal: { reason: 'no-picks' },
    });
  });

  it('refuses a slug the bundle does not offer, never substituting another wine', () => {
    expect(
      resolveBundleChoices(HOLIDAY_PACK, [
        { productSlug: '2023-among-the-ranks', units: 1 },
        { productSlug: '2024-among-the-ranks', units: 1 },
      ]),
    ).toEqual({
      ok: false,
      refusal: { reason: 'slug-not-offered', productSlug: '2024-among-the-ranks' },
    });
  });

  it('refuses a slug that matches more than one candidate', () => {
    expect(resolveBundleChoices(GROUPED, [{ productSlug: 'cab', units: 1 }])).toEqual({
      ok: false,
      refusal: {
        reason: 'slug-ambiguous',
        productSlug: 'cab',
        candidateVariationIds: ['cab-750', 'cab-1500'],
      },
    });
  });

  it('refuses units that are not a whole number of at least one', () => {
    for (const units of [0, -1, 1.5]) {
      expect(
        resolveBundleChoices(HOLIDAY_PACK, [{ productSlug: '2023-hermosillo', units }]),
      ).toEqual({
        ok: false,
        refusal: { reason: 'invalid-units', productSlug: '2023-hermosillo', units },
      });
    }
  });

  it('refuses too few units in a group', () => {
    expect(
      resolveBundleChoices(HOLIDAY_PACK, [{ productSlug: '2023-hermosillo', units: 1 }]),
    ).toEqual({
      ok: false,
      refusal: {
        reason: 'units-out-of-range',
        groupId: 'pAlAtAaEuqy_ygL6M33ZP',
        groupName: 'Group 1',
        units: 1,
        minUnits: 2,
        maxUnits: 2,
      },
    });
  });

  it('refuses too many units in a group', () => {
    expect(
      resolveBundleChoices(HOLIDAY_PACK, [
        { productSlug: '2023-hermosillo', units: 2 },
        { productSlug: '2022-hermosillo', units: 1 },
      ]),
    ).toMatchObject({
      ok: false,
      refusal: { reason: 'units-out-of-range', units: 3, maxUnits: 2 },
    });
  });

  it('refuses a group left empty that asks for at least one unit', () => {
    expect(resolveBundleChoices(GROUPED, [{ productSlug: 'roussanne', units: 1 }])).toMatchObject({
      ok: false,
      refusal: { reason: 'units-out-of-range', groupId: 'reds', units: 0, minUnits: 1 },
    });
  });

  it("refuses more of one candidate than the group's cap", () => {
    expect(resolveBundleChoices(GROUPED, [{ productSlug: 'syrah', units: 3 }])).toEqual({
      ok: false,
      refusal: {
        reason: 'candidate-cap-exceeded',
        groupId: 'reds',
        groupName: 'Reds',
        productSlug: 'syrah',
        units: 3,
        candidateCap: 2,
      },
    });
  });
});
