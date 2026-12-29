// Pure story fixtures for the purchase panel: a scenario says who the visitor
// is and what the store knows about the wine; `respond` turns a request into
// the Storefront API answer for that scenario. No fetch, no stores: the
// harness (purchase-panel-story-harness.tsx) installs these.
//
// The bodies follow the public API's wire shapes (GET /products/{slug},
// GET /auth/session, POST /purchase-context) as @bonafide/store-kit parses them.
import type { CartLine, CartSnapshot } from '@bonafide/store-kit/cart';
import type { ClubUpsell, PurchaseLens } from '@bonafide/store-kit/pdp';

/** Who is looking: signed out, signed in without a club membership, or a
 * signed-in club member. */
export type StoryVisitor = 'anonymous' | 'customer' | 'member';

/** What the store's availability says about the visitor and this wine.
 * - `open`: they may buy it, no limit.
 * - `allocated`: they may buy it within an allocation (4 of 6 left).
 * - `limit-reached`: their limit is used up (0 of 6 left).
 * - `denied`: the store refuses them this wine, with no request path.
 * - `by-request`: they can't buy it, but can ask to.
 * - `none`: the store sends no availability row for the wine. */
export type StoryAvailability =
  | 'open'
  | 'allocated'
  | 'limit-reached'
  | 'denied'
  | 'by-request'
  | 'none';

export interface StoryScenario {
  lens: PurchaseLens;
  visitor: StoryVisitor;
  availability: StoryAvailability;
  /** One 750 ml bottle (default), or Demi / Bottle / Magnum. */
  formats?: 'single' | 'multi';
  /** The store has the product but no price for it, so no add can be built. */
  unpriced?: boolean;
  /** The visitor's member price applies (20% off). */
  memberPrice?: boolean;
  /** The customer has a price of their own: $40 a bottle, where retail is $48
   * (`withPromotion`: and the harvest sale takes $8 off). Other formats are retail. */
  ownPrice?: 'plain' | 'withPromotion';
  /** The store's answer about the price: it never comes, or fails. */
  priceRead?: 'waits' | 'fails';
  /** Bottles of the selected format already in the cart. */
  inCart?: number;
  /** Root-only options: the composed tier passes them, the pre-assembled
   * panel cannot. */
  restricted?: boolean;
  publicQuantityLimit?: number;
  requestCap?: number;
  requestHref?: string;
  clubUpsell?: ClubUpsell;
}

export const STORY_SLUG = 'estate-cabernet-2022';
const ALTERNATIVE_SLUG = 'estate-merlot-2022';

export const STORY_SEED = {
  slug: STORY_SLUG,
  title: '2022 Estate Cabernet Sauvignon',
  fallbackUnitPriceCents: 5200,
};

export const STORY_ALTERNATIVES = [
  { label: 'TRY THE 2022 MERLOT', href: '#estate-merlot', slug: ALTERNATIVE_SLUG },
];

interface WireVariation {
  id: string;
  sku: string;
  price: number | null;
  isDefault?: boolean;
  unitName: string;
  volumeMl: number;
}

const BOTTLE: WireVariation = {
  id: 'var-750',
  sku: 'CAB22-750',
  price: 5200,
  isDefault: true,
  unitName: 'Bottle',
  volumeMl: 750,
};
const DEMI: WireVariation = {
  id: 'var-375',
  sku: 'CAB22-375',
  price: 2800,
  unitName: 'Demi',
  volumeMl: 375,
};
const MAGNUM: WireVariation = {
  id: 'var-1500',
  sku: 'CAB22-1500',
  price: 11000,
  unitName: 'Magnum',
  volumeMl: 1500,
};

function variationsFor(scenario: StoryScenario): WireVariation[] {
  const bottle = scenario.ownPrice ? { ...BOTTLE, price: 4800 } : BOTTLE;
  const all = scenario.formats === 'multi' ? [DEMI, bottle, MAGNUM] : [bottle];
  return scenario.unpriced ? all.map((variation) => ({ ...variation, price: null })) : all;
}

export function productBody(scenario: StoryScenario) {
  const variations = variationsFor(scenario);
  return {
    id: 'prod-cab-2022',
    slug: STORY_SLUG,
    name: 'Estate Cabernet Sauvignon',
    defaultVariation: variations.find((variation) => variation.isDefault) ?? variations[0],
    variations,
    purchase: { kind: 'product' },
  };
}

const alternativeBody = {
  id: 'prod-merlot-2022',
  slug: ALTERNATIVE_SLUG,
  name: 'Estate Merlot',
  defaultVariation: { id: 'merlot-750', sku: 'MER22-750', price: 4200, isDefault: true },
  variations: [{ id: 'merlot-750', sku: 'MER22-750', price: 4200, isDefault: true }],
};

function availabilityRow(availability: StoryAvailability) {
  switch (availability) {
    case 'open':
      return {
        status: 'available',
        canAddToCart: true,
        canAddToWishlist: false,
        quantityLimit: null,
      };
    case 'allocated':
      return {
        status: 'available',
        canAddToCart: true,
        canAddToWishlist: false,
        quantityLimit: { limit: 6, redeemed: 2, available: 4 },
      };
    case 'limit-reached':
      return {
        status: 'available',
        canAddToCart: false,
        canAddToWishlist: false,
        quantityLimit: { limit: 6, redeemed: 6, available: 0 },
      };
    case 'denied':
      return {
        status: 'restricted',
        canAddToCart: false,
        canAddToWishlist: false,
        quantityLimit: null,
      };
    case 'by-request':
      return {
        status: 'by_request',
        canAddToCart: false,
        canAddToWishlist: true,
        quantityLimit: null,
      };
    case 'none':
      return null;
  }
}

function ownPriceRow({ id, price }: WireVariation, withPromotion: boolean) {
  const retailPrice = price ?? 0;
  const isOwn = id === BOTTLE.id;
  const basePrice = isOwn ? 4000 : retailPrice;
  const off = isOwn && withPromotion ? 800 : 0;
  return {
    variationId: id,
    retailPrice,
    basePrice,
    basePriceKind: isOwn ? 'custom' : 'retail',
    customerPrice: basePrice - off,
    savings: off ? { amount: off, basisPoints: 2000 } : null,
    appliedPromotions: off ? [{ id: 'promo-harvest', name: 'Harvest sale' }] : [],
  };
}

/** POST /purchase-context. An anonymous visitor's read carries no prices or
 * memberships, as the store answers a request without its sign-in cookies. */
export function purchaseContextBody(scenario: StoryScenario, variationIds: readonly string[]) {
  const variations = variationsFor(scenario).filter((variation) =>
    variationIds.includes(variation.id),
  );
  const signedIn = scenario.visitor !== 'anonymous';
  return {
    pricing: scenario.ownPrice
      ? variations.map((variation) => ownPriceRow(variation, scenario.ownPrice === 'withPromotion'))
      : signedIn && scenario.memberPrice
        ? variations
            .filter((variation) => variation.price != null)
            .map((variation) => {
              const retail = variation.price ?? 0;
              const customer = Math.round(retail * 0.8);
              return {
                variationId: variation.id,
                retailPrice: retail,
                customerPrice: customer,
                savings: { amount: retail - customer, basisPoints: 2000 },
                appliedPromotions: [{ id: 'promo-club', name: 'Cellar Club Member Pricing' }],
              };
            })
        : [],
    availability: variations.flatMap((variation) => {
      const row = availabilityRow(scenario.availability);
      return row ? [{ productVariationId: variation.id, ...row }] : [];
    }),
    memberships:
      scenario.visitor === 'member'
        ? [{ id: 'membership-1', clubId: 'club-cellar', clubName: 'Cellar Club', status: 'active' }]
        : [],
  };
}

export interface ListWine {
  slug: string;
  title: string;
  sizes: { id: string; retail: number; own?: number }[];
}

/** The wines of the list stories: two with a price of the customer's own. */
export const LIST_WINES: ListWine[] = [
  {
    slug: 'estate-cabernet',
    title: '2022 Estate Cabernet',
    sizes: [{ id: 'cab', retail: 4800, own: 4000 }],
  },
  { slug: 'hillside-syrah', title: '2021 Hillside Syrah', sizes: [{ id: 'syrah', retail: 3600 }] },
  {
    slug: 'reserve-cabernet',
    title: '2019 Reserve Cabernet',
    sizes: [
      { id: 'reserve', retail: 7200, own: 6400 },
      { id: 'reserve-magnum', retail: 15000, own: 14000 },
    ],
  },
  { slug: 'estate-rose', title: '2024 Estate Rosé', sizes: [{ id: 'rose', retail: 2800 }] },
];

/** One price of the customer's own for both sizes, at $48 and $96 retail. */
export const SAME_PRICE_WINE: ListWine = {
  slug: 'library-zinfandel',
  title: '2018 Library Zinfandel',
  sizes: [
    { id: 'zin', retail: 4800, own: 4000 },
    { id: 'zin-magnum', retail: 9600, own: 4000 },
  ],
};

/** POST /pricing/base. A size is named `<story>:<size>`: the page asks about
 * each one once, and every story is a page of its own. */
function basePricesBody(variationIds: readonly string[]) {
  const sizes = [...LIST_WINES, SAME_PRICE_WINE].flatMap((wine) => wine.sizes);
  return {
    signedIn: true,
    prices: variationIds.flatMap((variationId) => {
      const size = sizes.find((each) => each.id === variationId.split(':').pop());
      if (!size) return [];
      const { retail, own = retail } = size;
      const basePriceKind = own === retail ? 'retail' : 'custom';
      return [{ variationId, retailPrice: retail, basePrice: own, basePriceKind }];
    }),
  };
}

/** GET /auth/session. */
export function sessionBody(scenario: StoryScenario) {
  return scenario.visitor === 'anonymous'
    ? { status: 'anonymous' }
    : {
        status: 'authenticated',
        customer: { id: 'customer-1', firstName: 'Alex' },
        customPricesEnabled: scenario.ownPrice !== undefined,
      };
}

export interface StoryRequest {
  method: string;
  /** The path after the API base, e.g. `/products/estate-cabernet-2022`. */
  path: string;
  body: unknown;
}

export interface StoryResponse {
  status: number;
  body: unknown;
}

/** The store's answer to one request in a scenario. */
export function respond(scenario: StoryScenario, request: StoryRequest): StoryResponse {
  const [resource, id] = request.path.split('/').filter(Boolean);

  if (request.method === 'GET' && resource === 'products' && id === STORY_SLUG) {
    return { status: 200, body: productBody(scenario) };
  }
  if (request.method === 'GET' && resource === 'products' && id === ALTERNATIVE_SLUG) {
    return { status: 200, body: alternativeBody };
  }
  if (request.method === 'GET' && resource === 'auth' && id === 'session') {
    return { status: 200, body: sessionBody(scenario) };
  }
  if (request.method === 'POST' && resource === 'purchase-context') {
    if (scenario.priceRead === 'fails') return { status: 503, body: { error: 'unavailable' } };
    const variationIds = (request.body as { variationIds?: string[] } | null)?.variationIds ?? [];
    return { status: 200, body: purchaseContextBody(scenario, variationIds) };
  }
  if (request.method === 'POST' && resource === 'pricing' && id === 'base') {
    if (scenario.priceRead === 'fails') return { status: 503, body: { error: 'unavailable' } };
    const variationIds = (request.body as { variationIds?: string[] } | null)?.variationIds ?? [];
    return { status: 200, body: basePricesBody(variationIds) };
  }
  return { status: 404, body: { error: 'not_found' } };
}

/** The cart the scenario starts with. */
export function initialCart(scenario: StoryScenario): CartSnapshot {
  const variation = variationsFor(scenario).find((entry) => entry.isDefault) ?? BOTTLE;
  const lines: CartLine[] = scenario.inCart
    ? [
        {
          id: 'line-1',
          productId: STORY_SLUG,
          purchaseOptionId: variation.id,
          variantId: variation.id,
          sku: variation.sku,
          title: STORY_SEED.title,
          quantity: scenario.inCart,
          unitPrice: variation.price ?? STORY_SEED.fallbackUnitPriceCents,
        },
      ]
    : [];
  return cartWithLines(lines);
}

/** A cart snapshot holding `lines` (zero-quantity lines dropped). */
export function cartWithLines(lines: readonly CartLine[]): CartSnapshot {
  const active = lines.filter((line) => line.quantity > 0);
  return {
    id: 'story-cart',
    currency: 'USD',
    itemCount: active.reduce((total, line) => total + line.quantity, 0),
    subtotal: active.reduce((total, line) => total + line.quantity * line.unitPrice, 0),
    checkoutUrl: '#checkout',
    lines: active,
    updatedAt: new Date(0).toISOString(),
  };
}
