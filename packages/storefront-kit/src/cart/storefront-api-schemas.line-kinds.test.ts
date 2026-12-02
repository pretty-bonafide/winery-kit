import { describe, expect, it } from 'vitest';
import {
  normalizeStorefrontCartResponse,
  type StorefrontCartResponse,
  storefrontCartResponseSchema,
} from './storefront-api-schemas';

// Answers of the live public API (paco, 2026-12-01), kept verbatim so the
// kit's reading of them is pinned to what the platform really sends.

/** `GET /carts/current` after adding the 2026 Holiday Pack with two wines chosen. */
const LIVE_CONFIGURED_BUNDLE_CART = {
  id: '4V0epDES5zK4NWeiNPS5p',
  type: 'WEB_CART',
  customerId: null,
  items: [
    {
      id: 'NLYLaW5W-TQvlAqdRLCAv',
      draftId: '4V0epDES5zK4NWeiNPS5p',
      productVariationId: 'VOWtRULCOoNGBE3s5rEWf',
      name: '2026 Holiday Pack',
      productId: 'q5Ij5wquNLCWPpOka5J42',
      storedName: '2026 Holiday Pack',
      productSlug: '2026-holiday-pack',
      sku: null,
      listPrice: 13500,
      unitPriceOverride: null,
      basePrice: 13500,
      price: 13500,
      taxAmountCents: null,
      compReason: null,
      compQuantity: null,
      imageUrl: null,
      look: null,
      unitName: null,
      optionValues: [],
      quantity: 1,
      issues: 'none',
      traits: {
        discountable: true,
        taxable: true,
        fundable: true,
        quantityFixed: false,
        compable: true,
      },
      kind: 'catalog',
      parentItemId: null,
      configurationKey: 'Hb36agGFmOtTmUIHxvPnE×1,NArHapUncDijD8cwk3kiI×1|',
      modifiers: [],
      supportedFulfillmentModes: [
        'PICKUP',
        'SHIPPING',
        'FREIGHT_FORWARDING',
        'LOCAL_DELIVERY',
        'ON_PREMISE',
      ],
      giftRecipientEmail: null,
      giftMessage: null,
      components: [
        {
          id: 'veX8lRMDc7oDG7oEZrHqv',
          draftId: '4V0epDES5zK4NWeiNPS5p',
          productVariationId: 'Hb36agGFmOtTmUIHxvPnE',
          name: '2022 Among the Ranks',
          productId: 'LAEWDz-KhLN2jeZ_uwCdJ',
          storedName: '2022 Among the Ranks — Bottle',
          productSlug: '2022-among-the-ranks',
          sku: null,
          listPrice: 6750,
          unitPriceOverride: null,
          basePrice: 6750,
          price: 6750,
          taxAmountCents: null,
          compReason: null,
          compQuantity: null,
          imageUrl:
            'https://assets.prettygood.live/organization-assets/xL0h/images/2026/03/02/3YUxEe2Vheh0uIvhY-Pf6.png',
          look: null,
          unitName: 'Bottle',
          optionValues: [
            {
              label: 'Bottle',
            },
          ],
          quantity: 1,
          issues: 'none',
          traits: {
            discountable: true,
            taxable: true,
            fundable: true,
            quantityFixed: false,
            compable: true,
          },
          kind: 'component',
          parentItemId: 'NLYLaW5W-TQvlAqdRLCAv',
          lineTotalCents: 6750,
          componentShareCents: 6750,
          choice: {
            groupId: 'pAlAtAaEuqy_ygL6M33ZP',
            groupName: 'Group 1',
            upchargeCents: 0,
            chosenUnits: 1,
          },
        },
        {
          id: 'n_-d8_NE8EOn1FMCNmiec',
          draftId: '4V0epDES5zK4NWeiNPS5p',
          productVariationId: 'NArHapUncDijD8cwk3kiI',
          name: '2022 Hermosillo',
          productId: 'G9Zwtsn8ZtI56FYx5djWQ',
          storedName: '2022 Hermosillo — Bottle',
          productSlug: '2022-hermosillo',
          sku: null,
          listPrice: 6750,
          unitPriceOverride: null,
          basePrice: 6750,
          price: 6750,
          taxAmountCents: null,
          compReason: null,
          compQuantity: null,
          imageUrl:
            'https://assets.prettygood.live/organization-assets/xL0h/images/2026/03/02/hoy2bhfPGh-aNrvb6-9eN.png',
          look: null,
          unitName: 'Bottle',
          optionValues: [
            {
              label: 'Bottle',
            },
          ],
          quantity: 1,
          issues: 'none',
          traits: {
            discountable: true,
            taxable: true,
            fundable: true,
            quantityFixed: false,
            compable: true,
          },
          kind: 'component',
          parentItemId: 'NLYLaW5W-TQvlAqdRLCAv',
          lineTotalCents: 6750,
          componentShareCents: 6750,
          choice: {
            groupId: 'pAlAtAaEuqy_ygL6M33ZP',
            groupName: 'Group 1',
            upchargeCents: 0,
            chosenUnits: 1,
          },
        },
      ],
    },
    {
      id: 'veX8lRMDc7oDG7oEZrHqv',
      draftId: '4V0epDES5zK4NWeiNPS5p',
      productVariationId: 'Hb36agGFmOtTmUIHxvPnE',
      name: '2022 Among the Ranks',
      productId: 'LAEWDz-KhLN2jeZ_uwCdJ',
      storedName: '2022 Among the Ranks — Bottle',
      productSlug: '2022-among-the-ranks',
      sku: null,
      listPrice: 6750,
      unitPriceOverride: null,
      basePrice: 6750,
      price: 6750,
      taxAmountCents: null,
      compReason: null,
      compQuantity: null,
      imageUrl:
        'https://assets.prettygood.live/organization-assets/xL0h/images/2026/03/02/3YUxEe2Vheh0uIvhY-Pf6.png',
      look: null,
      unitName: 'Bottle',
      optionValues: [
        {
          label: 'Bottle',
        },
      ],
      quantity: 1,
      issues: 'none',
      traits: {
        discountable: true,
        taxable: true,
        fundable: true,
        quantityFixed: false,
        compable: true,
      },
      kind: 'component',
      parentItemId: 'NLYLaW5W-TQvlAqdRLCAv',
      lineTotalCents: 6750,
      componentShareCents: 6750,
      choice: {
        groupId: 'pAlAtAaEuqy_ygL6M33ZP',
        groupName: 'Group 1',
        upchargeCents: 0,
        chosenUnits: 1,
      },
    },
    {
      id: 'n_-d8_NE8EOn1FMCNmiec',
      draftId: '4V0epDES5zK4NWeiNPS5p',
      productVariationId: 'NArHapUncDijD8cwk3kiI',
      name: '2022 Hermosillo',
      productId: 'G9Zwtsn8ZtI56FYx5djWQ',
      storedName: '2022 Hermosillo — Bottle',
      productSlug: '2022-hermosillo',
      sku: null,
      listPrice: 6750,
      unitPriceOverride: null,
      basePrice: 6750,
      price: 6750,
      taxAmountCents: null,
      compReason: null,
      compQuantity: null,
      imageUrl:
        'https://assets.prettygood.live/organization-assets/xL0h/images/2026/03/02/hoy2bhfPGh-aNrvb6-9eN.png',
      look: null,
      unitName: 'Bottle',
      optionValues: [
        {
          label: 'Bottle',
        },
      ],
      quantity: 1,
      issues: 'none',
      traits: {
        discountable: true,
        taxable: true,
        fundable: true,
        quantityFixed: false,
        compable: true,
      },
      kind: 'component',
      parentItemId: 'NLYLaW5W-TQvlAqdRLCAv',
      lineTotalCents: 6750,
      componentShareCents: 6750,
      choice: {
        groupId: 'pAlAtAaEuqy_ygL6M33ZP',
        groupName: 'Group 1',
        upchargeCents: 0,
        chosenUnits: 1,
      },
    },
  ],
  subtotal: 13500,
  name: null,
  minItemCount: null,
  expiresAt: '2027-01-01T04:33:03.000Z',
};

// A gift card in `GET /carts/current` (live answer, paco, 2026-12-01): a
// `catalog` item whose `issues` is `gift_card`, its recipient and message on
// the line, `traits.quantityFixed` true.
const GIFT_CARD_ITEM = {
  id: 'gl_UFXnxcccwrU-eYE3NNb-0Wzn_wjV0Bo3',
  draftId: 'Dgxnsewf8jSbv_5ROjEGp',
  productVariationId: 'b9vZ9f8nmsLYvAJ4UPX6P',
  name: 'Gift Card',
  productId: 'LwvIPt8599opfliIxMCeQ',
  storedName: 'Gift Card',
  productSlug: 'gift-card',
  sku: 'GG100',
  listPrice: 10000,
  unitPriceOverride: null,
  basePrice: 10000,
  price: 10000,
  taxAmountCents: null,
  compReason: null,
  compQuantity: null,
  imageUrl: null,
  look: null,
  unitName: null,
  optionValues: [],
  quantity: 1,
  issues: 'gift_card',
  traits: {
    discountable: false,
    taxable: false,
    fundable: false,
    quantityFixed: true,
    compable: true,
  },
  kind: 'catalog',
  parentItemId: null,
  configurationKey: '',
  modifiers: [],
  supportedFulfillmentModes: ['DIGITAL'],
  giftRecipientEmail: 'probe@example.com',
  giftMessage: 'kit probe',
};

// A gift row written before denominations were variations (LEG-029): the
// `custom` arm, no variation, its own price.
const LEGACY_GIFT_CARD_ITEM = {
  kind: 'custom',
  id: 'gift-line-legacy',
  draftId: 'draft-1',
  productVariationId: null,
  parentItemId: null,
  productSlug: null,
  unitName: null,
  name: 'Gift Card',
  sku: null,
  listPrice: 10000,
  basePrice: 10000,
  price: 10000,
  imageUrl: null,
  quantity: 1,
  giftRecipientEmail: null,
  giftMessage: null,
  issues: 'gift_card',
};

function normalize(response: unknown) {
  return normalizeStorefrontCartResponse(
    storefrontCartResponseSchema.parse(response) as StorefrontCartResponse,
    { now: () => new Date('2026-12-01T00:00:00.000Z') },
  );
}

describe('a configured bundle in the cart read (live answer)', () => {
  const cart = normalize(LIVE_CONFIGURED_BUNDLE_CART);

  it('is one line, captioned with the chosen wines', () => {
    expect(cart.lines).toHaveLength(1);
    expect(cart.itemCount).toBe(1);
    expect(cart.subtotal).toBe(13500);
    const [line] = cart.lines;
    expect(line?.title).toBe('2026 Holiday Pack');
    expect(line?.unitPrice).toBe(13500);
    expect(line?.components).toEqual([
      { title: '2022 Among the Ranks — Bottle', quantity: 1 },
      { title: '2022 Hermosillo — Bottle', quantity: 1 },
    ]);
  });

  it('carries what was chosen, rebuilt from its components', () => {
    expect(cart.lines[0]?.configuration).toEqual({
      choices: [
        { candidateVariationId: 'Hb36agGFmOtTmUIHxvPnE', units: 1 },
        { candidateVariationId: 'NArHapUncDijD8cwk3kiI', units: 1 },
      ],
      modifierIds: [],
    });
  });

  it('is neither a gift card nor fixed in quantity', () => {
    expect(cart.lines[0]?.giftCard).toBeUndefined();
    expect(cart.lines[0]?.quantityFixed).toBeUndefined();
  });

  it('reads the choice when a component names it units instead of chosenUnits', () => {
    const [parent] = LIVE_CONFIGURED_BUNDLE_CART.items;
    const renamed = {
      ...LIVE_CONFIGURED_BUNDLE_CART,
      items: [
        {
          ...parent,
          components: parent?.components?.map(({ choice, ...component }) => ({
            ...component,
            choice: { groupId: choice.groupId, units: choice.chosenUnits },
          })),
        },
      ],
    };
    expect(normalize(renamed).lines[0]?.configuration?.choices).toHaveLength(2);
  });

  it('keeps the line configured, with no choice an add could equal, when a component cannot be read', () => {
    const [parent] = LIVE_CONFIGURED_BUNDLE_CART.items;
    const unreadable = {
      ...LIVE_CONFIGURED_BUNDLE_CART,
      items: [{ ...parent, components: [{ name: 'x', quantity: 1 }] }],
    };
    expect(normalize(unreadable).lines[0]?.configuration).toEqual({ choices: [], modifierIds: [] });
  });
});

describe('a gift card in the cart read (live answer)', () => {
  it('is a remove-only line with its amount, recipient and message', () => {
    const cart = normalize({ id: 'draft-1', items: [GIFT_CARD_ITEM] });
    expect(cart.lines).toEqual([
      expect.objectContaining({
        id: 'gl_UFXnxcccwrU-eYE3NNb-0Wzn_wjV0Bo3',
        productId: 'gift-card',
        title: 'Gift Card',
        quantity: 1,
        unitPrice: 10000,
        giftCard: { amountCents: 10000, recipientEmail: 'probe@example.com', message: 'kit probe' },
        quantityFixed: true,
      }),
    ]);
    expect(cart.lines[0]?.configuration).toBeUndefined();
  });

  it('reads a legacy gift row with no variation and no recipient', () => {
    const cart = normalize({ id: 'draft-1', items: [LEGACY_GIFT_CARD_ITEM] });
    expect(cart.lines[0]).toMatchObject({
      id: 'gift-line-legacy',
      giftCard: { amountCents: 10000 },
      quantityFixed: true,
    });
    expect(cart.lines[0]?.giftCard).not.toHaveProperty('recipientEmail');
  });

  it('marks any line the platform fixes in quantity, gift card or not', () => {
    const cart = normalize({
      id: 'draft-1',
      items: [{ ...GIFT_CARD_ITEM, issues: 'none', traits: { quantityFixed: true } }],
    });
    expect(cart.lines[0]?.giftCard).toBeUndefined();
    expect(cart.lines[0]?.quantityFixed).toBe(true);
  });

  it('leaves an ordinary line exactly as before', () => {
    const cart = normalize({
      id: 'draft-1',
      items: [{ ...GIFT_CARD_ITEM, issues: 'none', traits: { quantityFixed: false } }],
    });
    expect(Object.keys(cart.lines[0] ?? {}).sort()).toEqual(
      [
        'id',
        'productId',
        'purchaseOptionId',
        'variantId',
        'sku',
        'title',
        'quantity',
        'unitPrice',
        'imageUrl',
        'components',
      ].sort(),
    );
  });
});
