// What a buy button adds, for every way the store sells a product. The product
// fixtures are the kit shape of live reads: paco's 2026 holiday pack (a
// configured bundle) and gift card, and maha's holiday six-pack (a fixed bundle)
// and gift card.
import { describe, expect, it } from 'vitest';
import {
  fetchStorefrontProductBySlug,
  type StorefrontProduct,
  type StorefrontPurchase,
} from '../storefront-api/products';
import { checkGiftCardOrderFields, planCardPurchase, planCartAdd } from './cart-add-plan';
import { buildStorefrontCartProduct, type CartProductSeed } from './purchase-panel-state';

const WINE_SEED: CartProductSeed = {
  slug: 'example-cabernet-2022',
  title: 'Example Cabernet 2022',
  imageUrl: 'https://cms.example/cms-bottle.jpg',
  fallbackUnitPriceCents: 5200,
};

const WINE: StorefrontProduct = {
  id: 'prod_1',
  slug: 'example-cabernet-2022',
  name: 'Example Cabernet',
  imageUrl: 'https://store.example/store-bottle.jpg',
  defaultVariation: { id: 'var_bottle', sku: 'EXC22-750', price: 4800, unitName: 'Bottle' },
  variations: [{ id: 'var_bottle', sku: 'EXC22-750', price: 4800, unitName: 'Bottle' }],
};

/** The product add every 0.9 site sends today, as JSON, so any change shows. */
const WINE_ADD_JSON = JSON.stringify({
  productId: 'example-cabernet-2022',
  purchaseOptionId: 'var_bottle',
  variantId: 'var_bottle',
  sku: 'EXC22-750',
  quantity: 1,
  display: {
    imageUrl: 'https://store.example/store-bottle.jpg',
    title: 'Example Cabernet 2022',
    unitPrice: 4800,
  },
});

/** Maha's `holiday-sixer`: two wines, three bottles of each, $171. */
const SIXER_SEED: CartProductSeed = { slug: 'holiday-sixer', title: 'Holiday Sixer' };
const SIXER: StorefrontProduct = {
  id: 'prod_sixer',
  slug: 'holiday-sixer',
  name: 'Holiday Sixer',
  defaultVariation: { id: 'var_sixer', price: 17100 },
  variations: [{ id: 'var_sixer', price: 17100 }],
  purchase: {
    kind: 'fixed-bundle',
    components: [
      {
        componentVariationId: 'var_red',
        componentProductId: 'prod_red',
        productName: '2022 Estate Red',
        variationTitle: null,
        quantity: 3,
      },
      {
        componentVariationId: 'var_white',
        componentProductId: 'prod_white',
        productName: '2023 Estate White',
        variationTitle: null,
        quantity: 3,
      },
    ],
  },
};

/** Paco's `2026-holiday-pack` (three of its eight candidates): pick two, $135. */
const PACK_PURCHASE: Extract<StorefrontPurchase, { kind: 'configured-bundle' }> = {
  kind: 'configured-bundle',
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
          upchargeCents: 500,
        },
      ],
    },
  ],
};
const PACK_SEED: CartProductSeed = { slug: '2026-holiday-pack', title: 'Pick a Pair' };
const PACK: StorefrontProduct = {
  id: 'q5Ij5wquNLCWPpOka5J42',
  slug: '2026-holiday-pack',
  name: '2026 Holiday Pack',
  defaultVariation: { id: 'VOWtRULCOoNGBE3s5rEWf', price: 13500 },
  variations: [{ id: 'VOWtRULCOoNGBE3s5rEWf', price: 13500 }],
  purchase: PACK_PURCHASE,
};

/** Paco's gift card, sold for $100, $200, $500 and $1,000. */
const PACO_CARD_SEED: CartProductSeed = {
  slug: 'gift-card',
  title: 'Paco Gift Card',
  imageUrl: 'https://cms.example/card.jpg',
};
const PACO_CARD: StorefrontProduct = {
  id: 'prod_gift',
  slug: 'gift-card',
  name: 'Gift Card',
  variations: [],
  purchase: {
    kind: 'gift-card',
    amountsCents: [10000, 20000, 50000, 100000],
    messageMaxLength: 500,
  },
};

/** Maha's `physical-gift-card`, sold for $25 to $200. */
const MAHA_CARD_SEED: CartProductSeed = { slug: 'physical-gift-card', title: 'Gift Card' };
const MAHA_CARD: StorefrontProduct = {
  id: 'prod_maha_gift',
  slug: 'physical-gift-card',
  name: 'Physical Gift Card',
  imageUrl: 'https://store.example/maha-card.jpg',
  defaultVariation: { id: 'var_card_25', price: 2500 },
  variations: [{ id: 'var_card_25', price: 2500 }],
  purchase: {
    kind: 'gift-card',
    amountsCents: [2500, 5000, 10000, 15000, 20000],
    messageMaxLength: 500,
  },
};

const TICKET: StorefrontProduct = {
  ...WINE,
  slug: 'harvest-dinner',
  purchase: { kind: 'not-sold-here', cause: 'ticket' },
};

describe('planCartAdd: a product', () => {
  it('adds exactly what buildStorefrontCartProduct always has, with no descriptor', () => {
    const plan = planCartAdd({ seed: WINE_SEED, product: WINE });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(JSON.stringify(plan.input)).toBe(WINE_ADD_JSON);
    expect(JSON.stringify(buildStorefrontCartProduct(WINE_SEED, WINE))).toBe(WINE_ADD_JSON);
  });

  it("adds the same, byte for byte, when the read says it's a product", () => {
    const product = { ...WINE, purchase: { kind: 'product' } as const };
    const plan = planCartAdd({ seed: WINE_SEED, product });
    expect(plan.ok && JSON.stringify(plan.input)).toBe(WINE_ADD_JSON);
    expect(JSON.stringify(buildStorefrontCartProduct(WINE_SEED, product))).toBe(WINE_ADD_JSON);
  });

  it('has nothing to add without a priced default variation', () => {
    const product = { ...WINE, defaultVariation: { id: 'var_bottle' } };
    expect(planCartAdd({ seed: WINE_SEED, product })).toEqual({
      ok: false,
      problem: { kind: 'no-sellable-variation' },
    });
  });

  it('says the product was not read, with the join key', () => {
    expect(planCartAdd({ seed: WINE_SEED, product: null })).toEqual({
      ok: false,
      problem: { kind: 'product-unread', slug: 'example-cabernet-2022' },
    });
  });

  it('refuses an order for a product that is not sold by order', () => {
    const order = { kind: 'gift-card', amountCents: 10000, recipientEmail: 'a@b.co' } as const;
    expect(planCartAdd({ seed: WINE_SEED, product: WINE, order })).toEqual({
      ok: false,
      problem: { kind: 'order-mismatch', order: 'gift-card' },
    });
    expect(
      planCartAdd({
        seed: WINE_SEED,
        product: { ...WINE, purchase: { kind: 'product' } },
        order: { kind: 'configured-bundle', picks: [] },
      }),
    ).toEqual({
      ok: false,
      problem: { kind: 'order-mismatch', order: 'configured-bundle', purchase: 'product' },
    });
  });
});

describe('planCartAdd: a fixed bundle', () => {
  it('is a product add that carries its wines, so the line is captioned at once', () => {
    const plan = planCartAdd({ seed: SIXER_SEED, product: SIXER });
    expect(plan).toEqual({
      ok: true,
      input: {
        productId: 'holiday-sixer',
        purchaseOptionId: 'var_sixer',
        variantId: 'var_sixer',
        sku: undefined,
        quantity: 1,
        display: {
          imageUrl: undefined,
          title: 'Holiday Sixer',
          unitPrice: 17100,
          components: [
            { title: '2022 Estate Red', quantity: 3 },
            { title: '2023 Estate White', quantity: 3 },
          ],
        },
      },
    });
  });

  it('leaves the caption off when a wine has no name, rather than caption it short', () => {
    if (SIXER.purchase?.kind !== 'fixed-bundle') throw new Error('not a fixed bundle');
    const components = SIXER.purchase.components.map((component, index) =>
      index === 1 ? { ...component, productName: ' ' } : component,
    );
    const product: StorefrontProduct = { ...SIXER, purchase: { kind: 'fixed-bundle', components } };
    const plan = planCartAdd({ seed: SIXER_SEED, product });
    if (!plan.ok) throw new Error('no add');
    expect(plan.input.display).not.toHaveProperty('components');
    expect(plan.input.display?.unitPrice).toBe(17100);
  });
});

describe('bundle captions name a variation the way the platform does', () => {
  it("a fixed bundle's 750 and magnum of one wine are told apart", () => {
    const product: StorefrontProduct = {
      ...SIXER,
      purchase: {
        kind: 'fixed-bundle',
        components: [
          {
            componentVariationId: 'var_syrah',
            componentProductId: 'prod_syrah',
            productName: '2022 Syrah',
            variationTitle: null,
            quantity: 3,
          },
          {
            componentVariationId: 'var_syrah_magnum',
            componentProductId: 'prod_syrah',
            productName: '2022 Syrah',
            variationTitle: 'Magnum',
            quantity: 1,
          },
        ],
      },
    };
    const plan = planCartAdd({ seed: SIXER_SEED, product });
    expect(plan.ok && plan.input.display?.components).toEqual([
      { title: '2022 Syrah', quantity: 3 },
      { title: '2022 Syrah \u2014 Magnum', quantity: 1 },
    ]);
  });

  it("a configured bundle's caption is each candidate's units × its bottles, titled", () => {
    const [group] = PACK_PURCHASE.choiceGroups;
    if (!group) throw new Error('no group');
    const purchase: Extract<StorefrontPurchase, { kind: 'configured-bundle' }> = {
      ...PACK_PURCHASE,
      choiceGroups: [
        {
          ...group,
          maxUnits: 3,
          candidates: [
            ...group.candidates,
            {
              candidateVariationId: 'var_ranks_duo',
              productId: 'prod_ranks',
              productSlug: '2023-among-the-ranks-duo',
              name: '2023 Among the Ranks',
              variationTitle: 'Two-Pack',
              quantity: 2,
              upchargeCents: 0,
            },
          ],
        },
      ],
    };
    const plan = planCartAdd({
      seed: PACK_SEED,
      product: { ...PACK, purchase },
      order: {
        kind: 'configured-bundle',
        picks: [
          { productSlug: '2023-among-the-ranks-duo', units: 2 },
          { productSlug: '2023-hermosillo', units: 1 },
        ],
      },
    });
    expect(plan.ok && plan.input.display?.components).toEqual([
      { title: '2023 Among the Ranks \u2014 Two-Pack', quantity: 4 },
      { title: '2023 Hermosillo', quantity: 1 },
    ]);
  });
});

describe('planCartAdd: a configured bundle', () => {
  const picks = [
    { productSlug: '2023-among-the-ranks', units: 1 },
    { productSlug: '2023-hermosillo', units: 1 },
  ];

  it('needs the picks', () => {
    expect(planCartAdd({ seed: PACK_SEED, product: PACK })).toEqual({
      ok: false,
      problem: { kind: 'needs-order', purchase: 'configured-bundle' },
    });
  });

  it('adds the picks at the price the page showed', () => {
    const plan = planCartAdd({
      seed: PACK_SEED,
      product: PACK,
      order: { kind: 'configured-bundle', picks, expectedUnitPriceCents: 12000 },
    });
    expect(plan).toEqual({
      ok: true,
      input: {
        kind: 'configured-bundle',
        productVariationId: 'VOWtRULCOoNGBE3s5rEWf',
        productSlug: '2026-holiday-pack',
        choices: [
          { candidateVariationId: 'HYM-0nraEYxJtJQLLKJ3r', units: 1 },
          { candidateVariationId: 'JL_5CcXJF4jTN4wmEs5ku', units: 1 },
        ],
        expectedUnitPriceCents: 12000,
        quantity: 1,
        display: {
          title: '2026 Holiday Pack',
          unitPrice: 12000,
          components: [
            { title: '2023 Among the Ranks', quantity: 1 },
            { title: '2023 Hermosillo', quantity: 1 },
          ],
        },
      },
    });
  });

  it("adds at the kit's price for the picks when the page showed none", () => {
    const plan = planCartAdd({
      seed: PACK_SEED,
      product: PACK,
      order: {
        kind: 'configured-bundle',
        picks: [{ productSlug: '2023-rite-of-passage', units: 2 }],
      },
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.input.expectedUnitPriceCents).toBe(14500);
    expect(plan.input.display).toMatchObject({
      unitPrice: 14500,
      components: [{ title: '2023 Rite of Passage', quantity: 2 }],
    });
  });

  it('refuses a wine the bundle does not offer, never another in its place', () => {
    const plan = planCartAdd({
      seed: PACK_SEED,
      product: PACK,
      order: {
        kind: 'configured-bundle',
        picks: [
          { productSlug: '2023-among-the-ranks', units: 1 },
          { productSlug: '2021-among-the-ranks', units: 1 },
        ],
      },
    });
    expect(plan).toEqual({
      ok: false,
      problem: {
        kind: 'bundle-choices-refused',
        refusal: { reason: 'slug-not-offered', productSlug: '2021-among-the-ranks' },
      },
    });
  });

  it('refuses a pick that does not fill the group', () => {
    const plan = planCartAdd({
      seed: PACK_SEED,
      product: PACK,
      order: { kind: 'configured-bundle', picks: picks.slice(0, 1) },
    });
    expect(plan.ok || plan.problem).toMatchObject({
      kind: 'bundle-choices-refused',
      refusal: { reason: 'units-out-of-range', units: 1, minUnits: 2, maxUnits: 2 },
    });
  });

  it('has nothing to add without a default variation, never another variation', () => {
    const plan = planCartAdd({
      seed: PACK_SEED,
      product: { ...PACK, defaultVariation: undefined },
      order: { kind: 'configured-bundle', picks },
    });
    expect(plan).toEqual({ ok: false, problem: { kind: 'no-sellable-variation' } });
  });

  it('refuses a gift-card order', () => {
    const plan = planCartAdd({
      seed: PACK_SEED,
      product: PACK,
      order: { kind: 'gift-card', amountCents: 10000, recipientEmail: 'a@b.co' },
    });
    expect(plan).toEqual({
      ok: false,
      problem: { kind: 'order-mismatch', order: 'gift-card', purchase: 'configured-bundle' },
    });
  });
});

describe('planCartAdd: a gift card', () => {
  const order = {
    kind: 'gift-card',
    amountCents: 20000,
    recipientEmail: '  friend@example.com ',
    message: '  Happy holidays!  ',
  } as const;

  it('needs the order', () => {
    expect(planCartAdd({ seed: PACO_CARD_SEED, product: PACO_CARD })).toEqual({
      ok: false,
      problem: { kind: 'needs-order', purchase: 'gift-card' },
    });
  });

  it('adds one card of the amount for the recipient, text trimmed', () => {
    expect(planCartAdd({ seed: PACO_CARD_SEED, product: PACO_CARD, order })).toEqual({
      ok: true,
      input: {
        kind: 'gift-card',
        productId: 'prod_gift',
        productSlug: 'gift-card',
        amountCents: 20000,
        recipientEmail: 'friend@example.com',
        message: 'Happy holidays!',
        display: { title: 'Gift Card', imageUrl: 'https://cms.example/card.jpg' },
      },
    });
  });

  it("prefers the store's image and leaves out a blank message", () => {
    const plan = planCartAdd({
      seed: MAHA_CARD_SEED,
      product: MAHA_CARD,
      order: { kind: 'gift-card', amountCents: 2500, recipientEmail: 'a@b.co', message: '   ' },
    });
    expect(plan).toEqual({
      ok: true,
      input: {
        kind: 'gift-card',
        productId: 'prod_maha_gift',
        productSlug: 'physical-gift-card',
        amountCents: 2500,
        recipientEmail: 'a@b.co',
        display: { title: 'Physical Gift Card', imageUrl: 'https://store.example/maha-card.jpg' },
      },
    });
  });

  it("titles the line with the store's product name, as every cart read does", () => {
    const named = planCartAdd({ seed: PACO_CARD_SEED, product: PACO_CARD, order });
    expect(named.ok && named.input.display?.title).toBe('Gift Card');
    const unnamed = planCartAdd({
      seed: PACO_CARD_SEED,
      product: { ...PACO_CARD, name: ' ' },
      order,
    });
    expect(unnamed.ok && unnamed.input.display?.title).toBe('Paco Gift Card');
  });

  it('refuses an amount the card does not sell, never a near one', () => {
    const plan = planCartAdd({
      seed: MAHA_CARD_SEED,
      product: MAHA_CARD,
      order: { ...order, amountCents: 7500 },
    });
    expect(plan).toEqual({
      ok: false,
      problem: {
        kind: 'gift-card-order-refused',
        issues: [
          {
            field: 'amountCents',
            reason: 'amount-not-offered',
            amountCents: 7500,
            amountsCents: [2500, 5000, 10000, 15000, 20000],
          },
        ],
      },
    });
  });

  it('accepts the addresses the platform accepts', () => {
    for (const recipientEmail of ['friend@example.com', 'a.b+gift@sub.example.co.uk']) {
      const plan = planCartAdd({
        seed: PACO_CARD_SEED,
        product: PACO_CARD,
        order: { ...order, recipientEmail },
      });
      expect(plan.ok && plan.input.recipientEmail).toBe(recipientEmail);
    }
  });

  it('requires a well-formed recipient email', () => {
    for (const [recipientEmail, reason] of [
      ['', 'missing'],
      ['   ', 'missing'],
      ['friend', 'invalid'],
      ['friend@example', 'invalid'],
      ['two words@example.com', 'invalid'],
      // What the platform's `z.email()` refuses is a field issue here too.
      ['jane@gmail.c', 'invalid'],
      ['a@b.c.', 'invalid'],
      ['jöse@example.com', 'invalid'],
    ] as const) {
      const plan = planCartAdd({
        seed: PACO_CARD_SEED,
        product: PACO_CARD,
        order: { ...order, recipientEmail },
      });
      expect(plan.ok || plan.problem).toEqual({
        kind: 'gift-card-order-refused',
        issues: [{ field: 'recipientEmail', reason }],
      });
    }
  });

  it("refuses a message over the card's limit, and accepts one at it", () => {
    const atLimit = planCartAdd({
      seed: MAHA_CARD_SEED,
      product: MAHA_CARD,
      order: { ...order, amountCents: 5000, message: 'x'.repeat(500) },
    });
    expect(atLimit.ok).toBe(true);

    const over = planCartAdd({
      seed: MAHA_CARD_SEED,
      product: MAHA_CARD,
      order: { ...order, amountCents: 5000, message: 'x'.repeat(501) },
    });
    expect(over.ok || over.problem).toEqual({
      kind: 'gift-card-order-refused',
      issues: [{ field: 'message', reason: 'too-long', length: 501, maxLength: 500 }],
    });
  });

  it('lists every issue, in field order', () => {
    const plan = planCartAdd({
      seed: PACO_CARD_SEED,
      product: PACO_CARD,
      order: {
        kind: 'gift-card',
        amountCents: 1,
        recipientEmail: 'nope',
        message: 'x'.repeat(600),
      },
    });
    expect(plan.ok || plan.problem.kind).toBe('gift-card-order-refused');
    expect(
      !plan.ok &&
        plan.problem.kind === 'gift-card-order-refused' &&
        plan.problem.issues.map((issue) => issue.field),
    ).toEqual(['amountCents', 'recipientEmail', 'message']);
  });

  it('refuses a configured-bundle order', () => {
    expect(
      planCartAdd({
        seed: PACO_CARD_SEED,
        product: PACO_CARD,
        order: { kind: 'configured-bundle', picks: [] },
      }),
    ).toEqual({
      ok: false,
      problem: { kind: 'order-mismatch', order: 'configured-bundle', purchase: 'gift-card' },
    });
  });

  it('refuses an order when the read carried no descriptor', () => {
    const { purchase: _, ...card } = PACO_CARD;
    expect(planCartAdd({ seed: PACO_CARD_SEED, product: card, order })).toEqual({
      ok: false,
      problem: { kind: 'order-mismatch', order: 'gift-card' },
    });
  });
});

describe('planCartAdd: not sold here', () => {
  it('says why, with or without an order', () => {
    const problem = { kind: 'not-sold-here', cause: 'ticket' };
    expect(planCartAdd({ seed: WINE_SEED, product: TICKET })).toEqual({ ok: false, problem });
    expect(
      planCartAdd({
        seed: WINE_SEED,
        product: TICKET,
        order: { kind: 'gift-card', amountCents: 10000, recipientEmail: 'a@b.co' },
      }),
    ).toEqual({ ok: false, problem });
  });
});

describe('planCartAdd: needs a modifier, or a descriptor the kit cannot read', () => {
  const MODIFIED: StorefrontProduct = {
    ...WINE,
    slug: 'barrel-tasting',
    purchase: { kind: 'not-sold-here', cause: 'requires_modifiers' },
  };
  const FUTURE: StorefrontProduct = {
    ...WINE,
    slug: 'barrel-tasting',
    purchase: {
      kind: 'not-sold-here',
      cause: 'unrecognized',
      platform: { kind: 'not_sold_here', cause: 'waitlist_only' },
    },
  };

  it('has no add for either, even though each has a priced default variation', () => {
    for (const product of [MODIFIED, FUTURE]) {
      expect(buildStorefrontCartProduct(WINE_SEED, product)).toBeNull();
      expect(planCartAdd({ seed: WINE_SEED, product })).toEqual({
        ok: false,
        problem: product.purchase,
      });
      expect(planCardPurchase(WINE_SEED, product)).toMatchObject({ ...product.purchase });
      expect(planCardPurchase(WINE_SEED, product).kind).toBe('not-sold-here');
    }
  });

  it("plans the product read's answers end to end with no add", async () => {
    for (const purchase of [
      { kind: 'not_sold_here', cause: 'requires_modifiers' },
      { kind: 'not_sold_here', cause: 'waitlist_only' },
      { kind: 'season_pass' },
    ]) {
      const body = { ...WINE, slug: 'barrel-tasting', variations: WINE.variations, purchase };
      const product = await fetchStorefrontProductBySlug('barrel-tasting', {
        baseUrl: 'https://api.example.com/public/v1',
        publishableKey: 'pk_test',
        fetcher: (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch,
      });
      expect(product?.defaultVariation?.price).toBe(4800);
      const card = planCardPurchase(WINE_SEED, product);
      expect(card.kind).toBe('not-sold-here');
      expect(planCartAdd({ seed: WINE_SEED, product }).ok).toBe(false);
    }
  });
});

describe('planCardPurchase', () => {
  it('adds a product and a fixed bundle', () => {
    const wine = planCardPurchase(WINE_SEED, WINE);
    expect(wine.kind === 'add' && JSON.stringify(wine.input)).toBe(WINE_ADD_JSON);
    expect(wine.viewedProduct).toEqual({
      productSlug: 'example-cabernet-2022',
      productName: 'Example Cabernet 2022',
      priceCents: 4800,
    });
    expect(planCardPurchase(SIXER_SEED, SIXER)).toMatchObject({
      kind: 'add',
      input: { purchaseOptionId: 'var_sixer', display: { components: expect.any(Array) } },
    });
  });

  it('sends a gift card and a configured bundle to their page', () => {
    expect(planCardPurchase(PACO_CARD_SEED, PACO_CARD)).toEqual({
      kind: 'open-product-page',
      purchase: 'gift-card',
      viewedProduct: { productSlug: 'gift-card', productName: 'Gift Card' },
    });
    expect(planCardPurchase(MAHA_CARD_SEED, MAHA_CARD)).toEqual({
      kind: 'open-product-page',
      purchase: 'gift-card',
      viewedProduct: { productSlug: 'physical-gift-card', productName: 'Physical Gift Card' },
    });
    expect(planCardPurchase(PACK_SEED, PACK)).toEqual({
      kind: 'open-product-page',
      purchase: 'configured-bundle',
      viewedProduct: {
        productSlug: '2026-holiday-pack',
        productName: '2026 Holiday Pack',
        priceCents: 13500,
      },
    });
  });

  it('says a product is not sold here', () => {
    expect(planCardPurchase(WINE_SEED, TICKET)).toEqual({
      kind: 'not-sold-here',
      cause: 'ticket',
      viewedProduct: {
        productSlug: 'harvest-dinner',
        productName: 'Example Cabernet 2022',
        priceCents: 4800,
      },
    });
  });

  it('is unavailable when the product was not read or has no price', () => {
    expect(planCardPurchase(WINE_SEED, null)).toEqual({
      kind: 'unavailable',
      problem: { kind: 'product-unread', slug: 'example-cabernet-2022' },
    });
    expect(planCardPurchase(WINE_SEED, { ...WINE, defaultVariation: undefined })).toEqual({
      kind: 'unavailable',
      problem: { kind: 'no-sellable-variation' },
      viewedProduct: { productSlug: 'example-cabernet-2022', productName: 'Example Cabernet 2022' },
    });
  });
});

describe('checkGiftCardOrderFields', () => {
  it('is empty for fields the planner takes', () => {
    expect(
      checkGiftCardOrderFields(
        { recipientEmail: ' friend@example.com ', message: 'Cheers' },
        { messageMaxLength: 500 },
      ),
    ).toEqual([]);
  });

  it('reports what the planner refuses, in the same shapes', () => {
    expect(
      checkGiftCardOrderFields(
        { recipientEmail: 'jane@gmail.c', message: 'x'.repeat(501) },
        {
          messageMaxLength: 500,
        },
      ),
    ).toEqual([
      { field: 'recipientEmail', reason: 'invalid' },
      { field: 'message', reason: 'too-long', length: 501, maxLength: 500 },
    ]);
    expect(checkGiftCardOrderFields({ recipientEmail: '  ' })).toEqual([
      { field: 'recipientEmail', reason: 'missing' },
    ]);
  });

  it('checks no length without a limit', () => {
    expect(
      checkGiftCardOrderFields({ recipientEmail: 'a@example.com', message: 'x'.repeat(5000) }),
    ).toEqual([]);
  });

  it('is the rule the planner applies', () => {
    for (const recipientEmail of ['', 'a@b.c.', 'jöse@example.com', 'friend@example.com']) {
      const plan = planCartAdd({
        seed: PACO_CARD_SEED,
        product: PACO_CARD,
        order: { kind: 'gift-card', amountCents: 10000, recipientEmail },
      });
      const issues = plan.ok
        ? []
        : plan.problem.kind === 'gift-card-order-refused'
          ? plan.problem.issues
          : null;
      expect(issues).toEqual(
        checkGiftCardOrderFields({ recipientEmail }, { messageMaxLength: 500 }),
      );
    }
  });
});
