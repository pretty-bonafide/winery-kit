// Functional core for the PDP purchase panel (winery-kit/docs/pdp docs).
// Pure resolution of API data + cart state + UI selection into a render-ready
// view model; all fetching and cart mutation stays in the island shell
// (use the usePurchasePanel hook from @bonafide/store-kit/react).
//
// Two purchase lenses share this machine:
// - `retail` (default): public catalog — anonymous visitors can buy; the
//   availability read only ever *blocks* a purchase (allocation caps, stock).
//   States: purchasable | in-cart | unavailable | members-only | not-allocated |
//   restricted | by-request | degraded.
//   When the platform denies THIS visitor the purchase, with no request path and
//   no `restricted` input, the dead end is members-only for an anonymous visitor
//   (sign in, or join the list) and not-allocated for a signed-in one — but only
//   when the caller opts in with `visitor` ('anonymous' | 'signed-in'). Without it
//   the denial stays `unavailable`, as it always was, and `isAuthenticated` keeps
//   its 0.7.1 meaning (the allocation ladder only). A
//   used-up cap and a sold-out wine stay `unavailable`. The anonymous read cannot
//   say WHY a wine is not public, so neither state promises that signing in
//   unlocks it.
// - `allocation`: members-only store — membership gates everything, and the
//   member's entitlement decides purchasable vs not-allocated. Anonymous and
//   non-member visitors see members-only (price visible, waiting-list CTA).
//   States: members-only | purchasable | in-cart | not-allocated | by-request | degraded.
//
// `restricted` (retail) is the per-wine entitlement gate: visible to everyone,
// purchasable by allocated customers. Only ever asserted from an affirmative
// `restricted: true` input (offer-level fact — site/CMS-supplied until a
// public availability API lands);
// copy is scarcity-first (LIMITED ALLOCATION / "select members"), never
// membership mechanics, and the price stays full-strength — gated, not gone.
//
// `by-request` is the platform wishlist: a *request to purchase* that may be
// approved immediately, not a notify-me list. Asserted from affirmative
// availability facts (`canAddToWishlist` without purchase) on either lens, and
// it outranks the unavailable/not-allocated dead ends — the request path being
// open means more to the customer than "you can't buy this".
//
// `degraded` is the display-only state: nothing blocked the purchase, but the
// page could not wire an add-to-cart input (no storefront product or sellable
// variation resolved), so the panel shows the price with a disabled CTA.
// It is only ever asserted from an affirmative `hasCartProduct: false` —
// callers that don't know (direct view-model builds) keep the purchasable
// default.
import type { AddToCartInput, CartLine, CartLineComponent } from '../cart/cart-types.js';
import { formatUsdCents } from '../money.js';
import type {
  CustomerMembership,
  QuantityLimit,
  VariationAvailability,
  VariationPricing,
} from '../storefront-api/customer-context.js';
import { isRecognizedMembership } from '../storefront-api/membership-status.js';
import type {
  StorefrontFixedBundleComponent,
  StorefrontProduct,
  StorefrontProductOption,
  StorefrontProductVariation,
  StorefrontPurchase,
} from '../storefront-api/products.js';
import { bundleComponentTitle, cartLineTitle, variationLabel } from './line-names.js';
import {
  type OwnPricePromotion,
  type PriceRead,
  type ShownPrice,
  shownPrice,
} from './shown-price.js';
import { type ViewedProduct, viewedProductOf } from './viewed-product.js';

export type PurchaseLens = 'retail' | 'allocation';

export type PurchasePanelState =
  | 'purchasable'
  | 'in-cart'
  | 'unavailable'
  | 'members-only'
  | 'not-allocated'
  | 'restricted'
  | 'by-request'
  | 'degraded';

export interface PurchaseFormatView {
  id: string;
  name: string;
  volume: string;
  price: string;
  retailPrice?: string;
}

/** One selectable value of a product option (e.g. "Black" under Color). */
export interface PurchaseOptionValueView {
  id: string;
  label: string;
  /** The currently selected variation carries this value. */
  selected: boolean;
  /** Some variation carries this value, so choosing it always lands on a
   * real variation (via resolveVariationForOptionValue's fallback on a
   * partial grid). Values no variation carries are unavailable. */
  available: boolean;
}

/** A product option axis (e.g. Color, Size) — replaces the flat format list
 * for products with options. Ordered by `position`, values by `position`. */
export interface PurchaseOptionView {
  id: string;
  name: string;
  values: PurchaseOptionValueView[];
}

/** Where to send a customer when this wine can't be purchased. */
export interface AlternativeSuggestion {
  label: string;
  href: string;
}

/** A ranked recovery candidate carrying its storefront join key, so the island
 * can verify the candidate is itself sellable before offering it (a verified
 * alternative never points at another dead PDP). */
export interface AlternativeCandidate extends AlternativeSuggestion {
  /** Storefront product slug; without one the candidate can't be verified. */
  slug?: string;
}

/** Site-supplied club-discount marketing facts, pre-formatted — anonymous
 * visitors can't call the pricing preview, and the client does no price math.
 * Brands choose the presentation from these parts:
 * - one brand renders the club price as a primary price-row element
 *   (`label` "CLUB PRICE:" + `price` "$41.60" beside retail);
 * - another renders a secondary caption teaser
 *   (`note` "Cellar Club members pay $58.50 (save 10%)" + `cta` club link).
 * Every field is optional; parts render nothing when their datum is absent. */
export interface ClubUpsell {
  /** Eyebrow/label beside the club price (e.g. "CLUB PRICE:"). */
  label?: string;
  /** Pre-formatted club price (e.g. "$41.60") for primary presentations. */
  price?: string;
  /** Prose teaser (e.g. "Cellar Club members pay $58.50 (save 10%)"). */
  note?: string;
  /** Club-page CTA (e.g. "JOIN THE WINE CLUB →" → /wine-club). */
  cta?: { label: string; href: string };
}

export interface PurchaseSummaryView {
  layout: 'simple' | 'unit' | 'member-inline' | 'member-stacked';
  /** Empty while the price loads, and when it didn't. */
  price: string;
  /** The struck price of a promotion. Never set for a customer's own price,
   * which crosses nothing out: `shown.retailCents` goes beside it. */
  retailPrice?: string;
  /** What the price is, for a panel that waits for the customer's own
   * (`PurchasePanelInput.priceRead`). Absent: the price is as it always was. */
  shown?: ShownPrice;
  /** With a price of the customer's own: "Retail price $48", to stand beside it. */
  retailNote?: string;
  /** With a promotion on it: "Harvest sale: $8 off. You pay $32." */
  promotionNote?: string;
  caption?: string;
  unit?: string;
  savingsNote?: string;
  /** Name of the promotion behind the member price (`appliedPromotions[0]`),
   * rendered verbatim per the mocks (e.g. "Cellar Club Member Pricing"). */
  promotionName?: string;
}

export interface PurchasePanelView {
  state: PurchasePanelState;
  memberBadge?: string;
  /** Flat variation list (wine formats). Undefined when the product has
   * options — the option groups replace it. */
  formats?: PurchaseFormatView[];
  /** Option groups — present only when the product has at least one option. */
  options?: PurchaseOptionView[];
  selectedVariationId?: string;
  summary: PurchaseSummaryView;
  cartLine?: { id: string; quantity: number };
  cartNote?: string;
  entitlementStatus?: string;
  unavailableNote?: string;
  /** Members-only status copy for anonymous / non-member visitors. */
  membersOnlyNote?: string;
  /** Waiting-list CTA for the members-only state, and for a retail visitor the
   * platform denies (not-allocated) — never an enabled purchase CTA. */
  waitingListCta?: { label: string; href: string };
  /** Sign-in action for the members-only state — present only when the site
   * supplied `signInHref` and the visitor is known to be signed out. */
  signInCta?: { label: string; href: string };
  /** Club-discount marketing teaser — present only for non-members on a
   * purchasable PDP (members see their real pricing instead). */
  clubUpsell?: ClubUpsell;
  /** Eyebrow of the fractal scarcity status row ("LIMITED ALLOCATION",
   * "BY REQUEST") — restricted / by-request / members-only states. The same
   * row slot shows `entitlementStatus` once personal facts exist. */
  scarcityStatus?: string;
  /** Public, offer-level cap beside the eyebrow ("LIMIT 6 PER CUSTOMER",
   * "LIMIT 2 REQUESTS PER CUSTOMER") — renders even signed out. */
  scarcityCap?: string;
  /** Designed sentence for the restricted / by-request states. */
  scarcityNote?: string;
  /** REQUEST TO PURCHASE destination — present in by-request when the site
   * supplied `requestHref` (interim link until the purchase-request API). */
  requestCta?: { label: string; href: string };
  canIncrement: boolean;
  canPurchase: boolean;
}

export interface PurchasePanelInput {
  variations: StorefrontProductVariation[];
  /** Product option axes (Color, Size…). Absent/empty → the flat format list. */
  options?: StorefrontProductOption[];
  selectedVariationId?: string;
  /** Which purchase model resolves the panel state. Default: retail. */
  lens?: PurchaseLens;
  /** Whether the visitor has an authenticated store session (allocation lens:
   * membership gates everything). Unchanged since 0.7.1; the retail lens does
   * not read it — see `visitor`. */
  isAuthenticated?: boolean;
  /** OPT-IN for the permission-denied arm. Who the visitor is, once the caller
   * KNOWS it: 'anonymous' makes a retail denial `members-only` and offers SIGN IN;
   * 'signed-in' makes it `not-allocated`. Absent (unknown) is exactly 0.7.1: a
   * retail denial is `unavailable`, no sign-in action, and the view carries no
   * new keys. */
  visitor?: 'anonymous' | 'signed-in';
  /** Waiting-list destination for the members-only / not-allocated CTA. The
   * allocation lens falls back to `DEFAULT_WAITING_LIST_HREF`; the retail lens
   * renders the CTA only when this is supplied. */
  waitingListHref?: string;
  /** Where the members-only state's SIGN IN action goes (the site's login
   * start). Omitted → no sign-in action. The action is offered only with
   * `visitor: 'anonymous'`. */
  signInHref?: string;
  pricing?: VariationPricing[] | null;
  /** The price read of a visitor who may have prices of their own, or whose
   * sign-in isn't known: no amount shows before it has answered. Omit it for
   * everyone else, and `pricing` and the product's public price show at once. */
  priceRead?: PriceRead;
  availability?: VariationAvailability[] | null;
  memberships?: CustomerMembership[] | null;
  cartLines?: CartLine[];
  /** CMS fallback price label (e.g. "$52") when no storefront variation resolves. */
  fallbackPriceLabel?: string;
  /** Whether the page resolved an add-to-cart input for this product. An
   * affirmative `false` (no storefront product or sellable variation) is the
   * only thing that asserts the degraded state; omit when unknown. */
  hasCartProduct?: boolean;
  /** Remaining-quantity block from the last allocation_exceeded cart error (M5). */
  errorQuantityLimit?: QuantityLimit | null;
  /** Display noun for quantities, e.g. "bottle". */
  unitNoun?: string;
  /** Club-discount marketing teaser, shown to non-members on purchasable PDPs.
   * Pass only when the brand runs club discounts; the kit gates rendering. */
  clubUpsell?: ClubUpsell;
  /** Affirmative offer-level entitlement gate ("this wine is restricted") —
   * site/CMS-supplied until the public availability API lands. Only `true`
   * ever asserts the restricted state; omit when unknown. */
  restricted?: boolean;
  /** Public per-customer cap on the offer (a fact that exists signed out) —
   * drives the scarcity cap row in restricted / members-only states. */
  publicQuantityLimit?: number;
  /** Per-offer request cap (`maxWishlist`) — drives the by-request cap row. */
  requestCap?: number;
  /** Where REQUEST TO PURCHASE sends the customer until the purchase-request
   * API ships (e.g. the external store's offer page). Omitted → the by-request
   * state renders its facts without a CTA. */
  requestHref?: string;
}

// Scarcity-first copy (per the design state sheets): the gate is framed as
// scarcity ("limited", "select"), never membership mechanics.
export const MEMBERS_ONLY_NOTE = 'Reserved for select members. Sign in to check your availability.';
export const WAITING_LIST_CTA_LABEL = 'JOIN THE WAITING LIST';
export const SIGN_IN_CTA_LABEL = 'SIGN IN';
export const NOT_ALLOCATED_NOTE = 'Not in your current allocation';
export const UNAVAILABLE_NOTE = 'This wine is not currently available for purchase.';
export const LIMIT_REACHED_NOTE = "You've reached your allocation limit.";
export const DEFAULT_WAITING_LIST_HREF = '/waiting-list';
export const RESTRICTED_STATUS = 'LIMITED ALLOCATION';
export const RESTRICTED_NOTE = 'Reserved for select members. Sign in to check your availability.';
export const BY_REQUEST_STATUS = 'BY REQUEST';
export const BY_REQUEST_NOTE =
  'Available by request. Submit a request to purchase — many requests are approved immediately.';
export const PRICE_FAILED_NOTE = "The price didn't load.";
export const PRICE_RETRY_LABEL = 'Try again';
export const REQUEST_CTA_LABEL = 'REQUEST TO PURCHASE';

export function resolveSelectedVariation(
  variations: StorefrontProductVariation[],
  selectedId?: string,
): StorefrontProductVariation | undefined {
  return (
    variations.find((variation) => variation.id === selectedId) ??
    variations.find((variation) => variation.isDefault) ??
    variations[0]
  );
}

/** The variation reached by choosing `optionValueId` for `optionId`: prefer
 * the variation matching the current selection with that one value swapped;
 * else the first variation (array order) carrying the value; else undefined
 * (the value has no variation — the caller keeps the current selection). */
export function resolveVariationForOptionValue(
  variations: StorefrontProductVariation[],
  selectedVariationId: string | undefined,
  optionId: string,
  optionValueId: string,
): StorefrontProductVariation | undefined {
  const selected = resolveSelectedVariation(variations, selectedVariationId);
  const target = swapOptionValue(selected, optionId, optionValueId);
  return (
    variations.find((variation) => matchesOptionSelection(variation, target)) ??
    variations.find((variation) => optionValueOf(variation, optionId) === optionValueId)
  );
}

export function formatVolume(volumeMl?: number | null): string {
  if (volumeMl == null || volumeMl <= 0) return '';
  if (volumeMl < 1000) return `${volumeMl} ML`;
  return `${trimNumber(volumeMl / 1000)} L`;
}

export function formatSavingsNote(savings: { amount: number; basisPoints: number }): string {
  return `You save ${formatUsdCents(savings.amount)} (${trimNumber(savings.basisPoints / 100)}%)`;
}

function formatPromotionNote({ name, offCents, payCents }: OwnPricePromotion): string {
  const off = `${formatUsdCents(offCents)} off. You pay ${formatUsdCents(payCents)}.`;
  return name ? `${name}: ${off}` : off;
}

export function buildPurchasePanelView(input: PurchasePanelInput): PurchasePanelView {
  const lens = input.lens ?? 'retail';
  const unitNoun = input.unitNoun ?? 'bottle';
  const selected = resolveSelectedVariation(input.variations, input.selectedVariationId);
  const pricingById = new Map((input.pricing ?? []).map((entry) => [entry.variationId, entry]));
  const availabilityById = new Map(
    (input.availability ?? []).map((entry) => [entry.productVariationId, entry]),
  );

  const selectedPricing = selected ? pricingById.get(selected.id) : undefined;
  const selectedAvailability = selected ? availabilityById.get(selected.id) : undefined;
  const cartLine = selected
    ? input.cartLines?.find((line) => line.purchaseOptionId === selected.id)
    : undefined;

  // Any membership the kit recognizes, skipping a release or on hold included;
  // what the member may buy is the availability read's answer, not this.
  const membership = input.memberships?.find(isRecognizedMembership);
  const memberBadge = membership ? `SIGNED IN · ${membership.clubName.toUpperCase()}` : undefined;
  const isMember = Boolean(input.isAuthenticated) && Boolean(membership);

  const options = buildOptionViews(input.options, input.variations, selected);
  const formats =
    !options && input.variations.length > 1
      ? input.variations.map((variation) =>
          buildFormatView(variation, pricingById, input.priceRead),
        )
      : undefined;

  const state =
    lens === 'allocation'
      ? resolveAllocationPanelState({
          cartLine,
          availability: selectedAvailability,
          // Distinguishes "the availability read returned data" from "it failed
          // or hasn't loaded": not-allocated is only ever asserted from
          // affirmative data.
          hasAvailabilityData: input.availability != null,
          hasCartProduct: input.hasCartProduct,
          isMember,
        })
      : resolveRetailPanelState({
          cartLine,
          availability: selectedAvailability,
          hasCartProduct: input.hasCartProduct,
          visitor: input.visitor,
          errorQuantityLimit: input.errorQuantityLimit,
          restricted: input.restricted,
        });
  const quantityCap = resolveQuantityCap(selectedAvailability, input.errorQuantityLimit);
  const cartQuantity = cartLine?.quantity ?? 0;

  // A blocked panel's row and note read the same limit, so they never disagree.
  // A purchasable panel's row stays on the read: the state ignores a cart
  // error there, and "0 OF 6" beside an enabled add would contradict it.
  const quantityLimit = resolveQuantityLimit(selectedAvailability, input.errorQuantityLimit);
  const entitlementStatus =
    lens === 'allocation'
      ? state === 'purchasable' && selectedAvailability?.quantityLimit
        ? formatEntitlementStatus(selectedAvailability.quantityLimit, unitNoun)
        : state === 'not-allocated' && quantityLimit
          ? formatEntitlementStatus(quantityLimit, unitNoun)
          : undefined
      : state === 'unavailable' && quantityLimit
        ? formatEntitlementStatus(quantityLimit, unitNoun)
        : undefined;

  const shown = input.priceRead && shownPrice(selected?.id, input.priceRead);
  const summary = buildSummaryView({
    fallbackPriceLabel: input.fallbackPriceLabel,
    // Option groups are a variation selector too: the summary captions the
    // selected variation the same way it does for multi-format wines.
    hasFormats: Boolean(formats || options),
    pricing: selectedPricing,
    shown,
    state,
    unitNoun,
    variation: selected,
  });

  return {
    state,
    memberBadge,
    formats,
    options,
    selectedVariationId: selected?.id,
    summary: shown ? { ...summary, shown } : summary,
    cartLine: cartLine ? { id: cartLine.id, quantity: cartLine.quantity } : undefined,
    cartNote: cartLine ? formatCartNote(cartLine.quantity, unitNoun) : undefined,
    entitlementStatus,
    unavailableNote:
      state === 'not-allocated'
        ? formatNotAllocatedNote(quantityLimit)
        : state === 'unavailable'
          ? formatUnavailableNote(quantityLimit)
          : undefined,
    membersOnlyNote: state === 'members-only' ? MEMBERS_ONLY_NOTE : undefined,
    // The upsell markets the club to visitors who aren't in it; a member sees
    // their real promotion pricing instead, never the teaser.
    clubUpsell: state === 'purchasable' && !membership ? input.clubUpsell : undefined,
    // The fractal scarcity status row: public, offer-level facts that render
    // even signed out; the same slot carries entitlementStatus once personal
    // facts exist. Members-only shares the restricted framing — on an
    // allocation store the whole catalog is one limited allocation.
    scarcityStatus:
      state === 'restricted' || state === 'members-only'
        ? RESTRICTED_STATUS
        : state === 'by-request'
          ? BY_REQUEST_STATUS
          : undefined,
    scarcityCap:
      state === 'restricted' || state === 'members-only'
        ? formatPublicCap(input.publicQuantityLimit)
        : state === 'by-request'
          ? formatRequestCap(input.requestCap)
          : undefined,
    scarcityNote:
      state === 'restricted'
        ? RESTRICTED_NOTE
        : state === 'by-request'
          ? BY_REQUEST_NOTE
          : undefined,
    requestCta:
      state === 'by-request' && input.requestHref
        ? { label: REQUEST_CTA_LABEL, href: input.requestHref }
        : undefined,
    waitingListCta: resolveWaitingListCta(state, lens, input.waitingListHref),
    // A new key only when there is a sign-in action: a view built without the
    // opt-in has exactly 0.7.1's keys.
    ...(state === 'members-only' && input.visitor === 'anonymous' && input.signInHref
      ? { signInCta: { label: SIGN_IN_CTA_LABEL, href: input.signInHref } }
      : {}),
    canIncrement: quantityCap === undefined || cartQuantity < quantityCap,
    canPurchase: state === 'purchasable' && hasPurchasablePrice(selected, input.fallbackPriceLabel),
  };
}

/** CMS-owned display seed for the cart line. The site resolves these from its
 * CMS alone (the join key + display name + image + editorial price); the island
 * fetches the storefront product client-side and merges the two into the
 * add-to-cart input. Keeping the seed CMS-only is what lets the PDP render
 * server-side with no storefront API read (RULES.md Rule 1). */
export interface CartProductSeed {
  /** Storefront product slug — the CMS-held join key the product is looked up by. */
  slug?: string;
  /** Cart-line title (CMS display name). */
  title: string;
  /** CMS image, used when the storefront product carries none. */
  imageUrl?: string;
  /** Editorial price in cents — the mock / fallback unit price. */
  fallbackUnitPriceCents?: number;
}

/** The variations + base cart input the island works from once the product
 * read resolves (live) or is synthesized (mock). */
export interface ResolvedCartProduct {
  variations: StorefrontProductVariation[];
  /** Product option axes; undefined for the mock (seed-only) resolution. */
  options?: StorefrontProductOption[];
  /** The product add for the default variation. Null when there is none: no
   * product, no priced default variation, or a product that is not added as a
   * plain product (`purchase` is a gift card, a configured bundle or not sold
   * here: see `purchase` and `planCartAdd`). */
  cartProduct: AddToCartInput | null;
  /** How the product is added to a cart, as the product read said (live only;
   * absent when the read carried none or it could not be read). A panel or card
   * branches on `purchase.kind`. */
  purchase?: StorefrontPurchase;
  /** What `product_viewed` reports for the read product (live only, when it was
   * read), so a product with no `cartProduct` still reports its views. */
  viewedProduct?: ViewedProduct;
}

/** Base add-to-cart input for a resolved storefront product, merging the CMS
 * display seed (title, image fallback) with the live product (ids, sku, price).
 * For a product with options the title carries the default variation's label
 * (see cartLineTitle). Null when the product has no purchasable default
 * variation — the panel then degrades. Mirrors the old per-site server
 * builder, now keyed off the seed.
 *
 * Only a product added as a plain product gets one: `purchase` absent,
 * `product` or `fixed-bundle`. A fixed bundle's input also carries its wines
 * (`display.components`), so its line is captioned at once. A gift card, a
 * configured bundle (both need the shopper's input: `planCartAdd`) and a
 * product not sold here give null. */
export function buildStorefrontCartProduct(
  seed: CartProductSeed,
  product: StorefrontProduct | null,
): AddToCartInput | null {
  const variation = product?.defaultVariation;
  if (!product || !variation || variation.price == null) return null;
  const { purchase } = product;
  if (purchase && purchase.kind !== 'product' && purchase.kind !== 'fixed-bundle') return null;
  const components =
    purchase?.kind === 'fixed-bundle' ? fixedBundleLineComponents(purchase.components) : [];

  return {
    productId: product.slug,
    purchaseOptionId: variation.id,
    variantId: variation.id,
    sku: variation.sku,
    quantity: 1,
    display: {
      imageUrl: variation.imageUrl ?? product.imageUrl ?? seed.imageUrl,
      title: cartLineTitle(seed.title, variation),
      unitPrice: variation.price,
      ...(components.length > 0 ? { components } : {}),
    },
  };
}

/** A fixed bundle's wines as its cart line captions them: each wine's name
 * (with its variation's title, as the platform names the line) and how many ONE
 * bundle holds. All or nothing, as the cart read's caption: a
 * component without a name or a count leaves the line uncaptioned until the
 * platform's own list arrives, never captioned short. */
function fixedBundleLineComponents(
  components: readonly StorefrontFixedBundleComponent[],
): CartLineComponent[] {
  const lineComponents = components.map((component) => ({
    title: bundleComponentTitle(component.productName, component.variationTitle),
    quantity: component.quantity,
  }));
  return lineComponents.every((component) => component.title !== '' && component.quantity >= 1)
    ? lineComponents
    : [];
}

/** Mock add-to-cart input for dev / unconfigured commerce — synthesized from
 * the CMS seed alone (no live product). Mirrors the old per-site mock builder. */
export function buildMockCartProduct(seed: CartProductSeed): AddToCartInput | null {
  if (!seed.slug) return null;

  return {
    productId: seed.slug,
    purchaseOptionId: seed.slug,
    quantity: 1,
    display: {
      imageUrl: seed.imageUrl,
      title: seed.title,
      unitPrice: seed.fallbackUnitPriceCents,
    },
  };
}

// Variations in server-sorted order (array order is the contract); a lone
// default variation still yields a one-entry list so format/in-cart logic works.
function resolveProductVariations(product: StorefrontProduct | null): StorefrontProductVariation[] {
  if (!product) return [];
  if (product.variations.length > 0) return product.variations;
  return product.defaultVariation ? [product.defaultVariation] : [];
}

/** Resolve the panel's variations + base cart input from a fetched storefront
 * product (live) or, when commerce is unconfigured, synthesize a single mock
 * variation + cart input from the CMS seed so dev still gets a working
 * mock-adapter add-to-cart (with in-cart detection). Pure: all fetching stays
 * in the island shell. */
export function resolveCartProduct(
  seed: CartProductSeed,
  product: StorefrontProduct | null,
  options: { configured: boolean },
): ResolvedCartProduct {
  if (!options.configured) {
    const cartProduct = buildMockCartProduct(seed);
    return {
      cartProduct,
      variations: cartProduct
        ? [
            {
              id: cartProduct.purchaseOptionId ?? seed.slug ?? '',
              price: cartProduct.display?.unitPrice,
              unitName: 'Bottle',
            },
          ]
        : [],
    };
  }

  return {
    cartProduct: buildStorefrontCartProduct(seed, product),
    variations: resolveProductVariations(product),
    options: product?.options,
    ...(product?.purchase ? { purchase: product.purchase } : {}),
    ...(product ? { viewedProduct: viewedProductOf(seed, product) } : {}),
  };
}

/** Derives the add-to-cart input for the selected variation from the page's
 * base input (which carries the display block and product id). The base title
 * is composed for the *default* variation, so pass the bare product title (the
 * CMS seed title) to re-title the line for the selected variation of a product
 * with options; without it the base title is kept. The line's price is the one
 * before promotions: the cart shows those, a member's price included, as a
 * saving. Pass the `ShownPrice` of a page that reads the customer's own prices;
 * one that isn't known is left out, and the cart's own answer fills it in. */
export function buildSelectedCartInput(
  base: AddToCartInput,
  variation: StorefrontProductVariation,
  pricing?: VariationPricing | ShownPrice,
  productTitle?: string,
): AddToCartInput {
  const unitPrice =
    pricing && 'kind' in pricing
      ? 'cents' in pricing
        ? pricing.cents
        : undefined
      : (pricing?.retailPrice ?? variation.price ?? base.display?.unitPrice);
  const title =
    productTitle === undefined ? base.display?.title : cartLineTitle(productTitle, variation);

  return {
    ...base,
    purchaseOptionId: variation.id,
    variantId: variation.id,
    sku: variation.sku ?? base.sku,
    display: { ...base.display, title, unitPrice },
  };
}

function buildFormatView(
  variation: StorefrontProductVariation,
  pricingById: Map<string, VariationPricing>,
  priceRead: PriceRead | undefined,
): PurchaseFormatView {
  const pricing = pricingById.get(variation.id);
  const discounted = Boolean(pricing?.savings);
  const priceCents = pricing?.customerPrice ?? variation.price;
  const format = {
    id: variation.id,
    name: formatVariationName(variation),
    volume: formatVolume(variation.volumeMl),
  };
  const shown = priceRead && shownPrice(variation.id, priceRead);
  if (shown && shown.kind !== 'retail') {
    return { ...format, price: shown.kind === 'own' ? formatUsdCents(shown.cents) : '' };
  }

  return {
    ...format,
    price: priceCents == null ? '' : formatUsdCents(priceCents),
    retailPrice: discounted && pricing ? formatUsdCents(pricing.retailPrice) : undefined,
  };
}

function formatVariationName(variation: StorefrontProductVariation): string {
  return (variationLabel(variation) ?? '').toUpperCase();
}

// Option groups for products with options; undefined when there are none so
// the flat format list stays the wine path.
function buildOptionViews(
  options: StorefrontProductOption[] | undefined,
  variations: StorefrontProductVariation[],
  selected: StorefrontProductVariation | undefined,
): PurchaseOptionView[] | undefined {
  if (!options || options.length === 0) return undefined;

  return sortByPosition(options).map((option) => ({
    id: option.id,
    name: option.name,
    values: sortByPosition(option.values).map((value) => ({
      id: value.id,
      label: value.value,
      selected: selected ? optionValueOf(selected, option.id) === value.id : false,
      available: variations.some((variation) => optionValueOf(variation, option.id) === value.id),
    })),
  }));
}

function sortByPosition<T extends { position: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.position - b.position);
}

function optionValueOf(
  variation: StorefrontProductVariation,
  optionId: string,
): string | undefined {
  return variation.optionValues?.find((entry) => entry.optionId === optionId)?.optionValueId;
}

// The selected variation's option values with one option's value replaced.
function swapOptionValue(
  selected: StorefrontProductVariation | undefined,
  optionId: string,
  optionValueId: string,
): Map<string, string> {
  const selection = new Map(
    (selected?.optionValues ?? []).map((entry) => [entry.optionId, entry.optionValueId]),
  );
  selection.set(optionId, optionValueId);
  return selection;
}

// A variation matches when its option values equal the selection exactly.
function matchesOptionSelection(
  variation: StorefrontProductVariation,
  selection: Map<string, string>,
): boolean {
  const values = variation.optionValues ?? [];
  return (
    values.length === selection.size &&
    values.every((entry) => selection.get(entry.optionId) === entry.optionValueId)
  );
}

// Retail: the availability read only ever blocks (caps, stock); absence of
// data means the public catalog default — purchasable, UNLESS the offer is
// affirmatively restricted (a gated wine never fabricates purchasability).
// Availability facts outrank the degraded wiring gap — they mean more to the
// customer than "this page couldn't build a cart input" — and an open request
// path (by-request) outranks every dead end.
function resolveRetailPanelState(context: {
  cartLine?: CartLine;
  availability?: VariationAvailability;
  hasCartProduct?: boolean;
  /** `undefined`: the caller did not opt in, so a denial stays `unavailable`. */
  visitor: 'anonymous' | 'signed-in' | undefined;
  /** The cap a cart error reported, when it is newer than the availability read. */
  errorQuantityLimit?: QuantityLimit | null;
  restricted?: boolean;
}): PurchasePanelState {
  if (context.cartLine) return 'in-cart';

  const availability = context.availability;
  if (
    availability &&
    (!availability.canAddToCart ||
      availability.permission === 'unavailable' ||
      availability.quantityLimit?.available === 0)
  ) {
    if (availability.canAddToWishlist) return 'by-request';
    if (context.restricted) return 'restricted';
    // The platform denied THIS visitor the purchase. A used-up cap and a sold-out
    // wine are not a denial of the visitor: they stay unavailable.
    const isDenied = !availability.canAddToCart || availability.permission === 'unavailable';
    const isCapReached =
      availability.quantityLimit?.available === 0 || context.errorQuantityLimit?.available === 0;
    if (
      isDenied &&
      !isCapReached &&
      availability.status !== 'sold_out' &&
      context.visitor !== undefined
    ) {
      return context.visitor === 'signed-in' ? 'not-allocated' : 'members-only';
    }
    return 'unavailable';
  }

  // Gated offer with no affirmative purchase fact for this visitor:
  // communicate the gate (scarcity-first), don't default to purchasable.
  if (!availability && context.restricted) return 'restricted';

  if (context.hasCartProduct === false) return 'degraded';

  return 'purchasable';
}

// Allocation ladder: in-cart wins (the line is already held), then membership
// gates everything (members-only store), then the member's entitlement decides
// purchasable vs not-allocated. A member with no entitlement row in a LOADED
// availability response is not-allocated — there are no public grants on an
// allocation store. But when the availability read failed (or hasn't arrived),
// we have no affirmative entitlement fact: asserting "Not in your current
// allocation" would be fabricating one, so degrade to members-only instead.
function resolveAllocationPanelState(context: {
  cartLine?: CartLine;
  availability?: VariationAvailability;
  hasAvailabilityData: boolean;
  hasCartProduct?: boolean;
  isMember: boolean;
}): PurchasePanelState {
  if (context.cartLine) return 'in-cart';
  if (!context.isMember) return 'members-only';
  if (!context.hasAvailabilityData) return 'members-only';

  const availability = context.availability;
  if (
    !availability?.canAddToCart ||
    availability.permission !== 'purchase' ||
    availability.quantityLimit?.available === 0
  ) {
    // An open request path outranks the not-allocated dead end (platform
    // wishlist = request to purchase, possibly approved immediately).
    if (availability?.canAddToWishlist) return 'by-request';
    return 'not-allocated';
  }

  // An allocated member the page couldn't wire an add-to-cart input for:
  // entitlement facts above mean more, so degraded is the last gate before
  // purchasable.
  if (context.hasCartProduct === false) return 'degraded';

  return 'purchasable';
}

// The allocation lens keeps its default destination (nullish, as ever); a retail
// site that never supplied one has no waiting list to send a visitor to.
function resolveWaitingListCta(
  state: PurchasePanelState,
  lens: PurchaseLens,
  waitingListHref: string | undefined,
): { label: string; href: string } | undefined {
  if (lens === 'allocation') {
    return state === 'members-only'
      ? { label: WAITING_LIST_CTA_LABEL, href: waitingListHref ?? DEFAULT_WAITING_LIST_HREF }
      : undefined;
  }
  const isOffered = state === 'members-only' || state === 'not-allocated';
  return isOffered && waitingListHref
    ? { label: WAITING_LIST_CTA_LABEL, href: waitingListHref }
    : undefined;
}

// The availability read's `available` is the customer's remaining purchasable
// quantity; an exceeds_limit cart error refreshes it with the server's latest.
function resolveQuantityCap(
  availability?: VariationAvailability,
  errorQuantityLimit?: QuantityLimit | null,
): number | undefined {
  return errorQuantityLimit?.available ?? availability?.quantityLimit?.available ?? undefined;
}

function buildSummaryView(context: {
  fallbackPriceLabel?: string;
  hasFormats: boolean;
  pricing?: VariationPricing;
  shown?: ShownPrice;
  state: PurchasePanelState;
  unitNoun: string;
  variation?: StorefrontProductVariation;
}): PurchaseSummaryView {
  const { fallbackPriceLabel, hasFormats, pricing, shown, state, unitNoun, variation } = context;
  const retailCents = pricing?.retailPrice ?? variation?.price;
  const discounted = Boolean(pricing?.savings);
  const priceCents = pricing?.customerPrice ?? variation?.price;
  const price = priceCents == null ? (fallbackPriceLabel ?? '') : formatUsdCents(priceCents);
  const caption =
    hasFormats && variation
      ? [formatVariationName(variation), formatVolume(variation.volumeMl)]
          .filter(Boolean)
          .join(' · ')
      : undefined;

  if (shown?.kind === 'loading' || shown?.kind === 'failed') {
    return { layout: 'simple', price: '', caption };
  }
  if (shown?.kind === 'own') {
    return {
      layout: hasFormats ? 'member-stacked' : 'member-inline',
      price: formatUsdCents(shown.cents),
      caption,
      retailNote: `Retail price ${formatUsdCents(shown.retailCents)}`,
      promotionNote: shown.promotion && formatPromotionNote(shown.promotion),
    };
  }

  if (discounted && pricing) {
    return {
      layout: hasFormats ? 'member-stacked' : 'member-inline',
      price,
      retailPrice: retailCents == null ? undefined : formatUsdCents(retailCents),
      caption,
      savingsNote: pricing.savings ? formatSavingsNote(pricing.savings) : undefined,
      promotionName: pricing.appliedPromotions[0]?.name,
    };
  }

  if (state === 'in-cart' && !hasFormats) {
    return { layout: 'unit', price, unit: `/ ${unitNoun}` };
  }

  return { layout: 'simple', price, caption };
}

function hasPurchasablePrice(
  variation: StorefrontProductVariation | undefined,
  fallbackPriceLabel?: string,
): boolean {
  return variation?.price != null || Boolean(fallbackPriceLabel);
}

function formatCartNote(quantity: number, unitNoun: string): string {
  return `${quantity} ${pluralize(unitNoun, quantity)} in your cart`;
}

function formatEntitlementStatus(quantityLimit: QuantityLimit, unitNoun: string): string {
  return `${quantityLimit.available} OF ${quantityLimit.limit} ${pluralize(unitNoun, quantityLimit.limit).toUpperCase()} REMAINING`;
}

// Public, offer-level caps — the signed-out half of the fractal status row.
function formatPublicCap(limit: number | undefined): string | undefined {
  if (limit == null) return undefined;
  return `LIMIT ${limit} PER CUSTOMER`;
}

function formatRequestCap(cap: number | undefined): string | undefined {
  if (cap == null) return undefined;
  return `LIMIT ${cap} ${cap === 1 ? 'REQUEST' : 'REQUESTS'} PER CUSTOMER`;
}

// The quantity limit is the only per-customer fact the row and the notes read:
// the store merges a customer's purchase grants on a variation into one limit,
// and its grant name is a source code, not a release name. A cart error's limit
// is newer than the read, so it wins.
function resolveQuantityLimit(
  availability: VariationAvailability | undefined,
  errorQuantityLimit: QuantityLimit | null | undefined,
): QuantityLimit | undefined {
  return errorQuantityLimit ?? availability?.quantityLimit ?? undefined;
}

// A limit of 0 was never an allocation, so it is not "used up".
function isQuantityLimitUsedUp(quantityLimit: QuantityLimit | undefined): boolean {
  return quantityLimit != null && quantityLimit.limit > 0 && quantityLimit.available === 0;
}

// A member whose limit is used up has an allocation, just none left; otherwise
// (no entitlement row, or a denial) the wine is not in their allocation.
function formatNotAllocatedNote(quantityLimit: QuantityLimit | undefined): string {
  return isQuantityLimitUsedUp(quantityLimit) ? LIMIT_REACHED_NOTE : NOT_ALLOCATED_NOTE;
}

// The mock's waitlist sentence is deferred with the waitlist CTA — see
// winery-kit/docs/storefront-api-pdp-modifications.md §4.
function formatUnavailableNote(quantityLimit: QuantityLimit | undefined): string {
  return isQuantityLimitUsedUp(quantityLimit) ? LIMIT_REACHED_NOTE : UNAVAILABLE_NOTE;
}

function pluralize(noun: string, count: number): string {
  return count === 1 ? noun : `${noun}s`;
}

function trimNumber(value: number): string {
  return String(Number(value.toFixed(2)));
}
