import { z } from 'zod';

// Wire contract per docs/storefront-api-pdp-modifications.md M1: one `price` per
// variation (promotion-evaluated customer pricing comes from customer context reads,
// never from a second price field here), `unitName` is the display label, and
// `variations` array order is the contract (server-sorted volume-ascending).
// Product options (e.g. Color, Size) and each variation's option values are
// the non-wine axis: a merch variation carries `optionValues` + `derivedTitle`
// ("Navy + Mesh", "XS / blue") instead of a unit/volume.
const storefrontVariationOptionValueSchema = z
  .object({
    optionId: z.string().min(1),
    optionValueId: z.string().min(1),
  })
  .passthrough();

const storefrontVariationSchema = z
  .object({
    id: z.string().min(1),
    sku: z.string().nullable().optional(),
    price: z.number().nullable().optional(),
    isDefault: z.boolean().nullable().optional(),
    unitName: z.string().nullable().optional(),
    volumeMl: z.number().nullable().optional(),
    imageUrl: z.string().nullable().optional(),
    title: z.string().nullable().optional(),
    derivedTitle: z.string().nullable().optional(),
    optionValues: z.array(storefrontVariationOptionValueSchema).nullable().optional(),
  })
  .passthrough();

const storefrontProductOptionValueSchema = z
  .object({
    id: z.string().min(1),
    optionId: z.string().min(1),
    value: z.string(),
    position: z.number(),
  })
  .passthrough();

const storefrontProductOptionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    position: z.number(),
    values: z.array(storefrontProductOptionValueSchema).nullable().optional(),
  })
  .passthrough();

const storefrontProductSchema = z
  .object({
    id: z.string().min(1),
    slug: z.string().min(1),
    name: z.string().min(1),
    imageUrl: z.string().nullable().optional(),
    options: z.array(storefrontProductOptionSchema).nullable().optional(),
    defaultVariation: storefrontVariationSchema.nullable().optional(),
    variations: z.array(storefrontVariationSchema).nullable().optional(),
    // How the product is added to a cart (product detail only). Read apart from
    // the product (`storefrontPurchaseSchema`) so a descriptor the kit cannot
    // read costs `purchase`, never the product.
    purchase: z.unknown().optional(),
  })
  .passthrough();

const storefrontFixedBundleComponentSchema = z
  .object({
    componentVariationId: z.string().min(1),
    componentProductId: z.string().min(1),
    productName: z.string(),
    variationTitle: z.string().nullable(),
    quantity: z.number(),
  })
  .passthrough();

const storefrontChoiceCandidateSchema = z
  .object({
    candidateVariationId: z.string().min(1),
    productId: z.string().min(1),
    productSlug: z.string().min(1),
    name: z.string(),
    variationTitle: z.string().nullable(),
    quantity: z.number(),
    upchargeCents: z.number(),
  })
  .passthrough();

const storefrontChoiceGroupSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    minUnits: z.number(),
    maxUnits: z.number(),
    candidateCap: z.number().nullable(),
    candidates: z.array(storefrontChoiceCandidateSchema),
  })
  .passthrough();

const storefrontPurchaseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('product') }).passthrough(),
  z
    .object({
      kind: z.literal('fixed_bundle'),
      components: z.array(storefrontFixedBundleComponentSchema),
    })
    .passthrough(),
  z
    .object({
      kind: z.literal('configured_bundle'),
      basePriceCents: z.number(),
      choiceGroups: z.array(storefrontChoiceGroupSchema),
    })
    .passthrough(),
  z
    .object({
      kind: z.literal('gift_card'),
      amountsCents: z.array(z.number()),
      messageMaxLength: z.number().int(),
    })
    .passthrough(),
  // Any `cause`, classified by `notSoldHereOf`: a cause this kit does not
  // know is still a product that is never added.
  z.object({ kind: z.literal('not_sold_here'), cause: z.unknown() }).passthrough(),
]);

const storefrontProductsSchema = z.array(storefrontProductSchema);

type StorefrontProductResponse = z.output<typeof storefrontProductSchema>;
type StorefrontVariationResponse = z.output<typeof storefrontVariationSchema>;
type StorefrontProductOptionResponse = z.output<typeof storefrontProductOptionSchema>;

/** One option value a variation carries (join onto `StorefrontProductOption.values`). */
export interface StorefrontVariationOptionValue {
  optionId: string;
  optionValueId: string;
}

export interface StorefrontProductVariation {
  id: string;
  sku?: string;
  price?: number;
  isDefault?: boolean;
  unitName?: string;
  volumeMl?: number;
  imageUrl?: string;
  /** Explicit variation title (wines: "750"). */
  title?: string;
  /** Title derived from the option values ("Navy + Mesh", "XS / blue"). */
  derivedTitle?: string;
  /** The option values this variation represents; absent/empty for wines. */
  optionValues?: StorefrontVariationOptionValue[];
}

export interface StorefrontProductOptionValue {
  id: string;
  optionId: string;
  value: string;
  position: number;
}

/** A product option axis (e.g. Color) with its values. */
export interface StorefrontProductOption {
  id: string;
  name: string;
  position: number;
  values: StorefrontProductOptionValue[];
}

/** One wine inside a fixed bundle, as the product read lists it. */
export interface StorefrontFixedBundleComponent {
  componentVariationId: string;
  componentProductId: string;
  productName: string;
  variationTitle: string | null;
  quantity: number;
}

/** One wine a configured bundle offers. `productSlug` is the join key a site
 * matches its own CMS wines on (`resolveBundleChoices`). */
export interface StorefrontChoiceCandidate {
  candidateVariationId: string;
  productId: string;
  productSlug: string;
  name: string;
  variationTitle: string | null;
  /** Bottles per unit of this candidate. */
  quantity: number;
  /** Added to the bundle's price per unit chosen. */
  upchargeCents: number;
}

/** One choice a configured bundle asks for: between `minUnits` and `maxUnits`
 * units in all, at most `candidateCap` of any one candidate (`null`: no cap). */
export interface StorefrontChoiceGroup {
  id: string;
  name: string;
  minUnits: number;
  maxUnits: number;
  candidateCap: number | null;
  candidates: StorefrontChoiceCandidate[];
}

export interface StorefrontConfiguredBundlePurchase {
  kind: 'configured-bundle';
  basePriceCents: number;
  choiceGroups: StorefrontChoiceGroup[];
}

export interface StorefrontGiftCardPurchase {
  kind: 'gift-card';
  /** The amounts a card may be bought for, in cents. */
  amountsCents: number[];
  messageMaxLength: number;
}

/** Why a product is not sold on this storefront (the platform's `cause`): it
 * is booked as a `reservation`, sold beside a seat as a `ticket`, served only
 * at the winery (`on_premise_only`), or every variation needs a modifier the
 * cart add cannot send (`requires_modifiers`). `unrecognized`: the platform
 * gave a cause, or a way of selling it, that this kit cannot read; the product
 * is still never added. */
export type StorefrontNotSoldHereCause =
  | 'reservation'
  | 'ticket'
  | 'on_premise_only'
  | 'requires_modifiers'
  | 'unrecognized';

/** A product that is never added to a cart here. */
export interface StorefrontNotSoldHere {
  kind: 'not-sold-here';
  cause: StorefrontNotSoldHereCause;
  /** Present only when `cause` is `unrecognized`: what the platform sent. Its
   * `kind` (`not_sold_here` with a `cause` the kit does not know, or a kind the
   * kit does not know, or one it could not read) and its `cause`, each null
   * when it sent none. */
  platform?: { kind: string | null; cause: string | null };
}

/** How a product is added to a cart (`GET /products/{slug}` `purchase`):
 * an ordinary product add, a fixed bundle (a product add that brings its
 * wines), a configured bundle (a product add with the shopper's choice), a
 * gift card, or not sold on this storefront. A descriptor the kit cannot read
 * is not sold here (`cause: 'unrecognized'`), never an ordinary add. */
export type StorefrontPurchase =
  | { kind: 'product' }
  | { kind: 'fixed-bundle'; components: StorefrontFixedBundleComponent[] }
  | StorefrontConfiguredBundlePurchase
  | StorefrontGiftCardPurchase
  | StorefrontNotSoldHere;

export interface StorefrontProduct {
  id: string;
  slug: string;
  name: string;
  imageUrl?: string;
  /** Option axes (Color, Size…); absent when the product has none (wines). */
  options?: StorefrontProductOption[];
  defaultVariation?: StorefrontProductVariation;
  /** All sellable variations in server-sorted order — render as received. */
  variations: StorefrontProductVariation[];
  /** How this product is added to a cart. Only the product detail read
   * (`fetchStorefrontProductBySlug`) carries it; absent from the catalog list
   * and from a server that predates it. One the kit cannot read is not sold
   * here (`cause: 'unrecognized'`). */
  purchase?: StorefrontPurchase;
}

// Config is injected by the site's imperative shell (its env-reading
// config module) — the kit never falls back to environment variables.
export interface FetchStorefrontProductOptions {
  baseUrl?: string;
  fetcher?: typeof fetch;
  origin?: string;
  publishableKey?: string;
}

export interface StorefrontProductSource {
  _id: string;
  storefrontProductSlug?: string;
}

export interface ConfiguredStorefrontProductFetchersOptions {
  getConfig: () => Pick<FetchStorefrontProductOptions, 'baseUrl' | 'publishableKey'> | undefined;
}

export interface ConfiguredStorefrontProductFetchers {
  fetchStorefrontProductBySlug: (
    slug: string | undefined,
    options?: FetchStorefrontProductOptions,
  ) => Promise<StorefrontProduct | null>;
  fetchStorefrontProducts: (
    options?: FetchStorefrontProductOptions,
  ) => Promise<StorefrontProduct[]>;
  fetchStorefrontProductsByWineId: (
    wines: StorefrontProductSource[] | null | undefined,
    options?: FetchStorefrontProductOptions,
  ) => Promise<Map<string, StorefrontProduct | null>>;
  isStorefrontProductApiConfigured: () => boolean;
}

export async function fetchStorefrontProductBySlug(
  slug: string | undefined,
  options: FetchStorefrontProductOptions = {},
): Promise<StorefrontProduct | null> {
  const { baseUrl, publishableKey } = options;

  if (!slug || !baseUrl || !publishableKey) return null;

  const url = `${normalizeBaseUrl(baseUrl)}/products/${encodeURIComponent(slug)}`;
  const response = await safeFetch(options.fetcher ?? fetch, {
    origin: options.origin,
    publishableKey,
    url,
  });

  // A failed product read degrades the PDP to unavailable; with the cart island
  // as the only product reader, this console breadcrumb (slug + failure class)
  // is the single operational signal for a bad CMS slug, an origin-allowlist /
  // publishable-key problem, or a 5xx — never let it fail silently.
  if (!response) {
    console.error(`[storefront] product read failed (network/blocked): "${slug}" ${url}`);
    return null;
  }
  if (!response.ok) {
    console.error(
      `[storefront] product read "${slug}" -> ${response.status} ${response.statusText} ${url}`,
    );
    return null;
  }

  try {
    const parsed = storefrontProductSchema.safeParse(await response.json());
    if (!parsed.success) {
      console.error(`[storefront] product read "${slug}" returned an unexpected body ${url}`);
      return null;
    }

    return normalizeStorefrontProduct(parsed.data);
  } catch {
    console.error(`[storefront] product read "${slug}" returned invalid JSON ${url}`);
    return null;
  }
}

export async function fetchStorefrontProducts(
  options: FetchStorefrontProductOptions = {},
): Promise<StorefrontProduct[]> {
  const { baseUrl, publishableKey } = options;

  if (!baseUrl || !publishableKey) return [];

  const url = `${normalizeBaseUrl(baseUrl)}/products`;
  const response = await safeFetch(options.fetcher ?? fetch, {
    origin: options.origin,
    publishableKey,
    url,
  });

  if (!response) {
    console.error(`[storefront] product catalog read failed (network/blocked): ${url}`);
    return [];
  }
  if (!response.ok) {
    console.error(
      `[storefront] product catalog read -> ${response.status} ${response.statusText} ${url}`,
    );
    return [];
  }

  try {
    const parsed = storefrontProductsSchema.safeParse(await response.json());
    if (!parsed.success) {
      console.error(`[storefront] product catalog read returned an unexpected body ${url}`);
      return [];
    }

    return parsed.data.map(normalizeStorefrontProduct);
  } catch {
    console.error(`[storefront] product catalog read returned invalid JSON ${url}`);
    return [];
  }
}

export async function fetchStorefrontProductsByWineId(
  wines: StorefrontProductSource[] | null | undefined,
  options: FetchStorefrontProductOptions = {},
) {
  const wineList = wines ?? [];
  if (wineList.length === 0) return new Map<string, StorefrontProduct | null>();

  const productsBySlug = new Map(
    (await fetchStorefrontProducts(options)).map((product) => [product.slug, product]),
  );

  return new Map(
    wineList.map((wine) => [
      wine._id,
      wine.storefrontProductSlug ? (productsBySlug.get(wine.storefrontProductSlug) ?? null) : null,
    ]),
  );
}

export function createConfiguredStorefrontProductFetchers({
  getConfig,
}: ConfiguredStorefrontProductFetchersOptions): ConfiguredStorefrontProductFetchers {
  function withSiteConfig(options: FetchStorefrontProductOptions = {}) {
    const config = getConfig();
    return {
      baseUrl: config?.baseUrl,
      publishableKey: config?.publishableKey,
      ...options,
    };
  }

  return {
    fetchStorefrontProductBySlug: (slug, options) =>
      fetchStorefrontProductBySlug(slug, withSiteConfig(options)),
    fetchStorefrontProducts: (options) => fetchStorefrontProducts(withSiteConfig(options)),
    fetchStorefrontProductsByWineId: (wines, options) =>
      fetchStorefrontProductsByWineId(wines, withSiteConfig(options)),
    isStorefrontProductApiConfigured: () => {
      const config = getConfig();
      return Boolean(config?.baseUrl && config?.publishableKey);
    },
  };
}

interface SafeFetchOptions {
  origin?: string;
  publishableKey: string;
  url: string;
}

function safeFetch(fetcher: typeof fetch, options: SafeFetchOptions) {
  return Promise.resolve()
    .then(() =>
      fetcher(options.url, {
        headers: createProductRequestHeaders(options),
      }),
    )
    .catch(() => null);
}

function normalizeStorefrontProduct(product: StorefrontProductResponse): StorefrontProduct {
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    imageUrl: product.imageUrl ?? undefined,
    options: product.options?.map(normalizeStorefrontProductOption),
    defaultVariation: product.defaultVariation
      ? normalizeStorefrontVariation(product.defaultVariation)
      : undefined,
    variations: (product.variations ?? []).map(normalizeStorefrontVariation),
    ...purchaseOf(product.purchase),
  };
}

const KNOWN_NOT_SOLD_HERE_CAUSES: ReadonlySet<string> = new Set<StorefrontNotSoldHereCause>([
  'reservation',
  'ticket',
  'on_premise_only',
  'requires_modifiers',
]);

/** A `not_sold_here` descriptor's `cause` as the kit's: a known one as itself,
 * anything else `unrecognized`. Not sold here either way. */
function notSoldHereOf(cause: unknown): StorefrontNotSoldHere {
  return typeof cause === 'string' && KNOWN_NOT_SOLD_HERE_CAUSES.has(cause)
    ? { kind: 'not-sold-here', cause: cause as StorefrontNotSoldHereCause }
    : unrecognizedPurchase('not_sold_here', cause);
}

function unrecognizedPurchase(kind: unknown, cause: unknown): StorefrontNotSoldHere {
  return {
    kind: 'not-sold-here',
    cause: 'unrecognized',
    platform: {
      kind: typeof kind === 'string' ? kind : null,
      cause: typeof cause === 'string' ? cause : null,
    },
  };
}

/** What a descriptor the kit cannot read means. It fails closed: a product
 * whose way of selling the kit cannot read (an unknown kind, a gift card or
 * configured bundle it cannot read) is not sold here, since an ordinary add
 * is one the platform refuses. A fixed bundle it cannot read only loses its
 * caption: the platform adds a fixed bundle with an ordinary add. */
function unreadablePurchaseOf(value: unknown): { purchase?: StorefrontPurchase } {
  const record =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  if (record.kind === 'fixed_bundle') return {};
  return { purchase: unrecognizedPurchase(record.kind, record.cause) };
}

/** `{ purchase }` from the read's descriptor (platform kinds in snake case,
 * the kit's in kebab case), nothing when it is absent, and not sold here when
 * it cannot be read (`unreadablePurchaseOf`). */
function purchaseOf(value: unknown): { purchase?: StorefrontPurchase } {
  if (value === undefined) return {};
  const parsed = storefrontPurchaseSchema.safeParse(value);
  if (!parsed.success) return unreadablePurchaseOf(value);
  const purchase = parsed.data;
  switch (purchase.kind) {
    case 'product':
      return { purchase: { kind: 'product' } };
    case 'fixed_bundle':
      return {
        purchase: {
          kind: 'fixed-bundle',
          components: purchase.components.map((component) => ({
            componentVariationId: component.componentVariationId,
            componentProductId: component.componentProductId,
            productName: component.productName,
            variationTitle: component.variationTitle,
            quantity: component.quantity,
          })),
        },
      };
    case 'configured_bundle':
      return {
        purchase: {
          kind: 'configured-bundle',
          basePriceCents: purchase.basePriceCents,
          choiceGroups: purchase.choiceGroups.map((group) => ({
            id: group.id,
            name: group.name,
            minUnits: group.minUnits,
            maxUnits: group.maxUnits,
            candidateCap: group.candidateCap,
            candidates: group.candidates.map((candidate) => ({
              candidateVariationId: candidate.candidateVariationId,
              productId: candidate.productId,
              productSlug: candidate.productSlug,
              name: candidate.name,
              variationTitle: candidate.variationTitle,
              quantity: candidate.quantity,
              upchargeCents: candidate.upchargeCents,
            })),
          })),
        },
      };
    case 'gift_card':
      return {
        purchase: {
          kind: 'gift-card',
          amountsCents: [...purchase.amountsCents],
          messageMaxLength: purchase.messageMaxLength,
        },
      };
    case 'not_sold_here':
      return { purchase: notSoldHereOf(purchase.cause) };
  }
}

function normalizeStorefrontVariation(
  variation: StorefrontVariationResponse,
): StorefrontProductVariation {
  return {
    id: variation.id,
    sku: variation.sku ?? undefined,
    price: variation.price ?? undefined,
    isDefault: variation.isDefault ?? undefined,
    unitName: variation.unitName ?? undefined,
    volumeMl: variation.volumeMl ?? undefined,
    imageUrl: variation.imageUrl ?? undefined,
    title: variation.title ?? undefined,
    derivedTitle: variation.derivedTitle ?? undefined,
    optionValues: variation.optionValues?.map(({ optionId, optionValueId }) => ({
      optionId,
      optionValueId,
    })),
  };
}

function normalizeStorefrontProductOption(
  option: StorefrontProductOptionResponse,
): StorefrontProductOption {
  return {
    id: option.id,
    name: option.name,
    position: option.position,
    values: (option.values ?? []).map(({ id, optionId, value, position }) => ({
      id,
      optionId,
      value,
      position,
    })),
  };
}

function createProductRequestHeaders(options: SafeFetchOptions) {
  const headers = new Headers({ Accept: 'application/json' });

  headers.set('X-Publishable-Key', options.publishableKey);
  if (options.origin) {
    headers.set('Origin', options.origin);
  }

  return headers;
}

function normalizeBaseUrl(baseUrl: string) {
  return baseUrl.replace(/\/+$/, '');
}
