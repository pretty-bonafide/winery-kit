// Credentialed customer-context reads for the PDP. Most callers should use
// POST /purchase-context; the narrower pricing, memberships, and availability
// fetchers stay available for focused callers. Paths + wire shapes track the
// live contract at /api/public/v1/openapi.json (see
// docs/storefront-api-pdp-modifications.md for the design notes).
//
// These are browser-side progressive enhancements: the auth cookies are HttpOnly
// on the store origin, so only credentialed browser requests can carry them.
// Every fetcher degrades to `null` on failure — callers degrade to their
// lens's designed anonymous state and never block on these.
import { z } from 'zod';
import type { StorefrontApiConfig } from './config.js';
import { type MembershipStatus, membershipStatusOf } from './membership-status.js';
import { hasPageSignedOut } from './page-sign-out.js';

const savingsSchema = z.object({
  amount: z.number(),
  basisPoints: z.number(),
});

const appliedPromotionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable().optional(),
  })
  .passthrough();

const pricingEntrySchema = z
  .object({
    variationId: z.string().min(1),
    retailPrice: z.number(),
    basePrice: z.number().optional(),
    basePriceKind: z.string().optional(),
    customerPrice: z.number(),
    savings: savingsSchema.nullable(),
    appliedPromotions: z.array(appliedPromotionSchema),
  })
  .passthrough();

const pricingPreviewResponseSchema = z.object({
  pricing: z.array(pricingEntrySchema),
});

const basePricesResponseSchema = z.object({
  signedIn: z.boolean(),
  prices: z.array(
    pricingEntrySchema.pick({
      variationId: true,
      retailPrice: true,
      basePrice: true,
      basePriceKind: true,
    }),
  ),
});

const quantityLimitSchema = z.object({
  limit: z.number(),
  redeemed: z.number(),
  available: z.number(),
});

// Wire contract for POST /availability/customer: the store speaks `status`
// (openapi.json). parseAvailabilityResponse translates it into the panel's
// domain model (`permission`) at this boundary, so the pure view-model in
// pdp/purchase-panel-state.ts never sees the wire vocabulary. The store's `grant`
// is not read: its `name` is the entitlement's source code (`public`, `offer`, …),
// not a release name, and the store merges a customer's purchase grants on a
// variation into one limit, named after the first, so `quantityLimit` is the
// only per-customer fact the panel uses.
const availabilityStatusSchema = z.enum(['available', 'sold_out', 'restricted', 'by_request']);

const availabilityEntrySchema = z
  .object({
    productVariationId: z.string().min(1),
    status: availabilityStatusSchema,
    canAddToCart: z.boolean(),
    canAddToWishlist: z.boolean(),
    quantityLimit: quantityLimitSchema.nullable(),
  })
  .passthrough();

const availabilityResponseSchema = z.object({
  availability: z.array(availabilityEntrySchema),
});

// Memberships are read one by one (`normalizeMembershipEntries`): one the kit
// cannot read is left out, and never fails the whole read (and with it the
// shopper's member pricing and purchase access). Left out, it grants nothing.
// `status` is read as any string and classified by `membershipStatusOf`.
const membershipSchema = z
  .object({
    id: z.string().min(1),
    clubId: z.string().min(1),
    clubName: z.string().min(1),
    status: z.string(),
  })
  .passthrough();

const membershipsResponseSchema = z.object({
  memberships: z.array(z.unknown()),
});

const purchaseContextResponseSchema = z.object({
  signedIn: z.boolean().optional(),
  pricing: z.array(pricingEntrySchema),
  availability: z.array(availabilityEntrySchema),
  memberships: z.array(z.unknown()),
});

export interface VariationPricing {
  variationId: string;
  retailPrice: number;
  /** The price before promotions: this customer's own when `basePriceKind` is
   * `custom`. Both are absent when no size in the answer has a price of its own. */
  basePrice?: number;
  basePriceKind?: string;
  customerPrice: number;
  savings: { amount: number; basisPoints: number } | null;
  appliedPromotions: { id: string; name: string; description?: string }[];
}

/** A size's price before promotions (`POST /pricing/base`). */
export type BasePrice = Pick<
  VariationPricing,
  'variationId' | 'retailPrice' | 'basePrice' | 'basePriceKind'
>;

export interface BasePrices {
  /** False when the shopper is not signed in: the prices are then retail. */
  signedIn: boolean;
  /** One for each size the winery has. */
  prices: BasePrice[];
}

export interface QuantityLimit {
  limit: number;
  redeemed: number;
  available: number;
}

export type AvailabilityStatus = 'available' | 'sold_out' | 'restricted' | 'by_request';

export interface VariationAvailability {
  productVariationId: string;
  permission: 'purchase' | 'wishlist' | 'unavailable';
  /** The wire status `permission` was collapsed from; it tells `sold_out` from
   * `restricted`, which `permission` cannot. Optional: callers that build an
   * availability by hand omit it. */
  status?: AvailabilityStatus;
  canAddToCart: boolean;
  canAddToWishlist: boolean;
  quantityLimit: QuantityLimit | null;
}

export interface CustomerMembership {
  id: string;
  clubId: string;
  clubName: string;
  /** Any status but `unrecognized` makes the shopper a member on this site
   * (the badge, the allocation lens's member gate, no club upsell): see
   * `isRecognizedMembership`. */
  status: MembershipStatus;
  /** The status the platform sent, present only when `status` is
   * `unrecognized`. */
  platformStatus?: string;
}

export interface CustomerPurchaseContext {
  /** False when the store answered as to a visitor. Absent from an older store. */
  signedIn?: boolean;
  availability: VariationAvailability[];
  memberships: CustomerMembership[];
  pricing: VariationPricing[];
}

export interface CustomerContextClient {
  fetchPricingPreview(variationIds: string[]): Promise<VariationPricing[] | null>;
  /** Prices before promotions, for a list: up to 500 sizes in one request. */
  fetchBasePrices(variationIds: string[]): Promise<BasePrices | null>;
  fetchEntitlementAvailability(variationIds: string[]): Promise<VariationAvailability[] | null>;
  fetchMemberships(): Promise<CustomerMembership[] | null>;
  fetchPurchaseContext(variationIds: string[]): Promise<CustomerPurchaseContext | null>;
}

export interface CustomerContextClientOptions {
  fetcher?: typeof fetch;
  /** Default `'include'`. `'omit'` asks as an anonymous visitor: the answer
   * then carries no customer's prices or memberships. */
  credentials?: RequestCredentials;
}

export function createCustomerContextClient(
  config: StorefrontApiConfig,
  options: CustomerContextClientOptions = {},
): CustomerContextClient {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const fetcher = options.fetcher ?? fetch;

  async function request(path: string, body?: unknown): Promise<unknown | null> {
    // A page that has signed out (page-sign-out.ts) sends nothing more.
    if (hasPageSignedOut()) return null;
    const headers = new Headers({
      Accept: 'application/json',
      'X-Publishable-Key': config.publishableKey,
    });

    const init: RequestInit = {
      credentials: options.credentials ?? 'include',
      headers,
      method: body === undefined ? 'GET' : 'POST',
    };

    if (body !== undefined) {
      headers.set('Content-Type', 'application/json');
      init.body = JSON.stringify(body);
    }

    try {
      const response = await fetcher(`${baseUrl}${path}`, init);
      if (!response.ok) return null;
      return (await response.json()) as unknown;
    } catch {
      return null;
    }
  }

  return {
    async fetchPricingPreview(variationIds) {
      if (variationIds.length === 0) return [];
      return parsePricingPreviewResponse(await request('/pricing/preview', { variationIds }));
    },

    async fetchBasePrices(variationIds) {
      const answer = await request('/pricing/base', { variationIds });
      return basePricesResponseSchema.safeParse(answer).data ?? null;
    },

    async fetchEntitlementAvailability(variationIds) {
      if (variationIds.length === 0) return [];
      return parseAvailabilityResponse(await request('/availability/customer', { variationIds }));
    },

    async fetchMemberships() {
      return parseMembershipsResponse(await request('/memberships'));
    },

    async fetchPurchaseContext(variationIds) {
      if (variationIds.length === 0) return { availability: [], memberships: [], pricing: [] };
      return parsePurchaseContextResponse(await request('/purchase-context', { variationIds }));
    },
  };
}

export function parsePricingPreviewResponse(body: unknown): VariationPricing[] | null {
  const parsed = pricingPreviewResponseSchema.safeParse(body);
  if (!parsed.success) return null;

  return normalizePricingEntries(parsed.data.pricing);
}

function normalizePricingEntries(
  entries: z.output<typeof pricingEntrySchema>[],
): VariationPricing[] {
  return entries.map((entry) => ({
    variationId: entry.variationId,
    retailPrice: entry.retailPrice,
    ...(entry.basePrice === undefined ? {} : { basePrice: entry.basePrice }),
    ...(entry.basePriceKind === undefined ? {} : { basePriceKind: entry.basePriceKind }),
    customerPrice: entry.customerPrice,
    savings: entry.savings,
    appliedPromotions: entry.appliedPromotions.map((promotion) => ({
      id: promotion.id,
      name: promotion.name,
      description: promotion.description ?? undefined,
    })),
  }));
}

// The store's availability `status` collapses into the panel's coarser purchase
// `permission`: only `available` is purchasable and `by_request` routes to the
// wishlist/request path; every other state blocks. The by-request vs
// restricted/unavailable split is decided downstream from canAddToWishlist, so a
// single blocking `permission` is all the core needs from this boundary.
const STATUS_TO_PERMISSION: Record<
  z.infer<typeof availabilityStatusSchema>,
  VariationAvailability['permission']
> = {
  available: 'purchase',
  by_request: 'wishlist',
  restricted: 'unavailable',
  sold_out: 'unavailable',
};

export function parseAvailabilityResponse(body: unknown): VariationAvailability[] | null {
  const parsed = availabilityResponseSchema.safeParse(body);
  if (!parsed.success) return null;

  return normalizeAvailabilityEntries(parsed.data.availability);
}

function normalizeAvailabilityEntries(
  entries: z.output<typeof availabilityEntrySchema>[],
): VariationAvailability[] {
  return entries.map((entry) => ({
    productVariationId: entry.productVariationId,
    permission: STATUS_TO_PERMISSION[entry.status],
    status: entry.status,
    canAddToCart: entry.canAddToCart,
    canAddToWishlist: entry.canAddToWishlist,
    quantityLimit: entry.quantityLimit,
  }));
}

export function parseMembershipsResponse(body: unknown): CustomerMembership[] | null {
  const parsed = membershipsResponseSchema.safeParse(body);
  if (!parsed.success) return null;

  return normalizeMembershipEntries(parsed.data.memberships);
}

function normalizeMembershipEntries(entries: unknown[]): CustomerMembership[] {
  return entries.flatMap((entry) => {
    const parsed = membershipSchema.safeParse(entry);
    if (!parsed.success) return [];
    const membership = parsed.data;
    return [
      {
        id: membership.id,
        clubId: membership.clubId,
        clubName: membership.clubName,
        ...membershipStatusOf(membership.status),
      },
    ];
  });
}

export function parsePurchaseContextResponse(body: unknown): CustomerPurchaseContext | null {
  const parsed = purchaseContextResponseSchema.safeParse(body);
  if (!parsed.success) return null;

  return {
    signedIn: parsed.data.signedIn,
    availability: normalizeAvailabilityEntries(parsed.data.availability),
    memberships: normalizeMembershipEntries(parsed.data.memberships),
    pricing: normalizePricingEntries(parsed.data.pricing),
  };
}
