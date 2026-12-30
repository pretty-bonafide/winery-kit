import type { Acquisition, UtmParams } from '../utm/core.js';

export type CartCurrency = 'USD';

export type CartErrorCode =
  | 'cart_request_failed'
  | 'cart_unavailable'
  | 'checkout_unavailable'
  | 'invalid_quantity'
  | 'item_unavailable'
  | 'price_changed'
  | 'allocation_exceeded'
  | 'authentication_required'
  /** The platform refused a configured bundle's choice (`configuration_refused`)
   * or a bundle added without one (`configuration_required`). */
  | 'configuration_refused'
  /** The platform refused a gift-card add (`gift_card_*`, `idempotency_key_reused`). */
  | 'gift_card_refused'
  /** The platform refused an event ticket (`ticket_*`); the refusal says why. */
  | 'ticket_refused'
  /** The line's quantity cannot change (a gift card, or a wine inside a bundle):
   * remove it instead. */
  | 'quantity_fixed'
  /** The request failed the platform's input schema (`invalid_input`); the
   * refusal carries its `issues`. */
  | 'invalid_input'
  /** This page signed out (`customerSessionStore.signOut()` succeeded): the
   * cart sends nothing more until the page reloads. */
  | 'signed_out';

/** Entitlement remaining-quantity block mirrored from the storefront API
 * (`data.quantityLimit` on `exceeds_limit` errors and the availability read —
 * see docs/storefront-api-pdp-modifications.md M4/M5). */
export interface CartQuantityLimit {
  limit: number;
  redeemed: number;
  available: number;
}

export interface CartErrorPayload {
  code: CartErrorCode;
  message: string;
  status?: number;
  recoverable?: boolean;
  /** Present on allocation_exceeded errors when the API reports the customer's
   * remaining entitlement — lets the PDP stepper cap quantity client-side. */
  quantityLimit?: CartQuantityLimit;
  /** The platform's raw error reason/code (lowercased) when the body carried
   * one — distinguishes 401 variants (`token_expired` refresh contract vs a
   * rejected cart token) that map to the same CartErrorCode. */
  reason?: string;
  /** What the platform refused, typed, when it answered a cart write with a
   * refusal (400/403/409). Its `message` is `CartErrorPayload.message`, shown
   * as given. */
  refusal?: CartRefusal;
  /** `message` is the kit's own and technical: the store gave no text for the
   * shopper. A failed change then says that it wasn't saved. */
  isTechnical?: true;
}

/** Why the platform refused a configured bundle's choice (`data.refusal` on
 * `configuration_refused`). The group and candidate names are the platform's. */
export type CartConfigurationRefusal =
  | {
      reason: 'group_unsatisfied' | 'modifier_group_unsatisfied';
      groupId: string;
      groupName: string;
    }
  | {
      reason: 'candidate_withdrawn' | 'candidate_out_of_stock';
      groupId: string;
      groupName: string;
      candidateVariationId: string;
      candidateName: string;
    }
  | { reason: 'stale_configuration'; groupId: string | null; groupName: string | null }
  | { reason: 'modifier_not_offered'; modifierId: string };

/** Why `not_offered` refused an add (`data.cause`). */
export type CartNotOfferedCause = 'not_offered' | 'on_premise_only' | 'reservation' | 'ticket';

/** One field the platform's input schema refused (`data.issues` on `invalid_input`). */
export interface CartInputIssue {
  message: string;
  path: (string | number)[];
}

/** Why the platform refused an event ticket. `ticket_not_listed`: the event or
 * the ticket class is no longer offered. `ticket_not_enough_seats`: some seats
 * are left, but fewer than the cart's tickets take. */
export type CartTicketRefusalReason =
  | 'ticket_sales_not_open'
  | 'ticket_sales_closed'
  | 'ticket_sold_out'
  | 'ticket_not_listed'
  | 'ticket_not_enough_seats';

/** A cart write the platform refused, by its `data.reason`, with the data that
 * reason carries. The platform's message for the shopper travels beside it
 * (`CartErrorPayload.message`). `unrecognized` is a reason this kit does not
 * know yet (the platform adds reasons): show its message. */
export type CartRefusal =
  | { reason: 'configuration_required' }
  | { reason: 'configuration_refused'; refusal: CartConfigurationRefusal | null }
  | { reason: 'price_changed'; unitPriceCents: number | null }
  | {
      reason:
        | 'gift_card_not_found'
        | 'gift_card_amount_not_offered'
        | 'gift_card_requires_gift_line'
        | 'idempotency_key_reused';
    }
  /** `itemIds`: the platform's ids of the cart lines refused, when it names them
   * (a refused checkout does; a refused add or change is for its own line). */
  | { reason: CartTicketRefusalReason; itemIds: string[] }
  | { reason: 'quantity_fixed' }
  | { reason: 'component_line_fixed' }
  | { reason: 'not_offered'; cause: CartNotOfferedCause | null }
  | { reason: 'out_of_stock' | 'insufficient_stock'; available: number | null }
  | { reason: 'exceeds_limit'; quantityLimit: CartQuantityLimit | null }
  | { reason: 'invalid_input'; issues: CartInputIssue[] }
  | { reason: 'invalid_request' }
  /** 403: not purchasable for this shopper (entitlement-gated). */
  | { reason: 'restricted' }
  /** 409: the cart is locked by a checkout in progress. */
  | { reason: 'cart_locked' }
  | { reason: 'unrecognized'; platformReason: string | null };

/** The words a cart shows for event tickets (`ticketCartCopy` from `/events`). */
export interface CartTicketCopy {
  /** Beneath the line's title: which ticket, and when. */
  caption: (event: CartLineEvent) => string;
  /** On a refused line and in the cart's error, in place of the platform's message. */
  refusal: (reason: CartTicketRefusalReason) => string;
}

/** One wine inside a bundle line: its display name and how many ONE bundle
 * holds (the platform's component quantity ÷ the bundle line's quantity, so it
 * does not move when the shopper changes the bundle's quantity). */
export interface CartLineComponent {
  title: string;
  quantity: number;
}

/** A gift card in the cart: one card per line, its quantity fixed at 1. */
export interface CartLineGiftCard {
  amountCents: number;
  /** Who the card is sent to; absent on a card the platform stored without one. */
  recipientEmail?: string;
  message?: string;
}

/** What the shopper chose for a configured (pick-your-own) bundle. */
export interface CartLineConfiguration {
  choices: BundleChoice[];
  modifierIds: string[];
}

/** The event a ticket line is for. */
export interface CartLineEvent {
  id: string;
  /** ISO 8601, in UTC. Show it in `timezone`. */
  startsAt: string;
  /** The venue's IANA time zone. */
  timezone: string;
  ticketClassName: string;
}

export type CartPriceStatus = 'loading' | 'failed';

export interface CartLine {
  id: string;
  productId: string;
  purchaseOptionId?: string;
  variantId?: string;
  sku?: string;
  title: string;
  quantity: number;
  /** The catalog price for each unit, in cents, before promotions. A member's
   * price is a promotion too: what it takes off is in the snapshot's `promotions`.
   * A customer with a price of their own has that one here. Means nothing (0)
   * while `priceStatus` is set. */
  unitPrice: number;
  /** Set only when the price isn't known: `loading` until the cart answers,
   * `failed` when it didn't load. Such a line is never $0. */
  priceStatus?: CartPriceStatus;
  imageUrl?: string;
  /** What a bundle line holds; absent on every other line. The bundle is ONE
   * line at the bundle's own price — its wines never appear as lines. */
  components?: CartLineComponent[];
  /** Present on a gift-card line, and only there. */
  giftCard?: CartLineGiftCard;
  /** Present on a configured-bundle line, and only there. Its `components`
   * name the chosen wines. An equal configuration added again joins the line. */
  configuration?: CartLineConfiguration;
  /** Present on an event-ticket line, and only there. */
  event?: CartLineEvent;
  /** The line's quantity cannot change (every gift card): it can only be
   * removed. */
  quantityFixed?: boolean;
}

export interface CartSnapshot {
  id: string;
  currency: CartCurrency;
  itemCount: number;
  /** The lines added up, in cents, before promotions. A line with a
   * `priceStatus` is not in it. */
  subtotal: number;
  checkoutUrl: string;
  lines: CartLine[];
  /** Order-level promotions normalized from the cart quote/calculation response.
   * Absent until quoted (see `CartAdapter.getPromotions`). */
  promotions?: CartPromotionView[];
  /** The checkout quote's own amounts for these contents. Absent until quoted,
   * after a failed quote, and from the moment the cart changes. */
  quote?: CartQuoteTotals;
  /** The cart couldn't be read after a change: `subtotal` isn't known until
   * `cartStore.retryRead()` or another read brings it. */
  subtotalFailed?: boolean;
  updatedAt: string;
}

/** What the store charges for the cart, in cents, before shipping and tax: the
 * total is `subtotal - savings`. */
export interface CartQuoteTotals {
  /** Before promotions. */
  subtotal: number;
  /** What the promotions take off together. */
  savings: number;
}

/** One checkout quote: its promotions, and its amounts when it names them. */
export interface CartQuote {
  promotions: CartPromotionView[];
  totals?: CartQuoteTotals;
}

/** How a line participates in the offer — drives the stepper's third cell and
 * the line's badges. `purchase` buys within the limit; `at-limit` has reached
 * the purchase limit so further taps add to the wishlist (a request, never
 * charged); `wishlist-only` is request-only (max purchase 0). */
export type CartLineMode = 'purchase' | 'at-limit' | 'wishlist-only';

export interface CartLineDiscount {
  kind: 'member' | 'sale';
  /** Short tag rendered beside the price, e.g. "MEMBER −20%" / "SALE −33%". */
  label: string;
  /** Optional savings sentence, e.g. "You save $9.00 a bottle · Club Member Pricing". */
  note?: string;
}

export interface CartLineStockBadge {
  kind: 'sold-out' | 'low-stock' | 'by-request';
  label: string;
}

/** Presentation view-model the shared `CartSidebar` renders. Sites map their
 * `CartLine` (plus any commerce enrichment) into this shape. The wishlist,
 * discount, format, and stock fields are all optional — the component degrades
 * to a plain purchase line when they are absent, so a site can adopt the
 * component before the wishlist/entitlement data pipeline exists. */
export interface CartLineView {
  id: string;
  productId: string;
  title: string;
  imageUrl?: string;
  /** Bottle format / unit, e.g. "750ML" — rendered as a badge by the name. */
  format?: string;
  /** Unit price before the cart's promotions, in cents: the footer adds these up
   * and takes off what `promotions` save. */
  unitPrice: number;
  /** The price isn't known (`CartLine.priceStatus`): the line waits, or says that
   * its price didn't load. The connected sidebar sets it after `mapLine`. */
  priceStatus?: CartPriceStatus;
  /** List price in cents; struck through when greater than `unitPrice`. */
  listPrice?: number;
  discount?: CartLineDiscount;
  /** Guaranteed / charged quantity. */
  purchaseQty: number;
  /** Effective purchase limit = min(offer max, stock). Reaching it flips the
   * stepper's plus into the wishlist heart. */
  purchaseLimit?: number;
  /** Requested beyond the limit — never charged at checkout. */
  wishlistQty?: number;
  mode: CartLineMode;
  stockBadge?: CartLineStockBadge;
  /** What a bundle line holds, captioned beneath it. Omit for an ordinary line. */
  components?: CartLineComponent[];
  /** A gift card: the sidebar shows its recipient and no quantity stepper. */
  giftCard?: CartLineGiftCard;
  /** An event ticket, captioned with the sidebar's `ticketCopy`. */
  event?: CartLineEvent;
  /** No quantity stepper: the line can only be removed. */
  quantityFixed?: boolean;
  /** Local persistence state for fast cart UIs. The shared cart store only emits
   * failed states for actionable recovery; host apps may pass pending when they
   * intentionally want to surface background persistence. */
  syncStatus?: 'pending' | 'failed';
  /** With `failed`: the line shows what the store has, so checkout stays open. */
  canCheckout?: boolean;
  /** The add failed (`CartLineSyncState.notAdded`): the subtotal leaves it out. */
  notAdded?: boolean;
  syncMessage?: string;
}

/** A cart-level (order) promotion rendered in the sidebar. Scope is automatic,
 * threshold-driven offers: a nudge toward the threshold while unmet, and a
 * savings/perk line once applied. The component renders whatever list it is
 * given and shows nothing when the list is empty. */
export interface CartPromotionView {
  id: string;
  /** Customer-facing name, e.g. "Free shipping over $150" or "15% off 6+ bottles". */
  title: string;
  /** Threshold met → applied to the order total. */
  applied: boolean;
  /** Shown while unmet — the nudge toward the threshold, e.g.
   * "Add $20 more for free shipping" or "Add 1 more bottle to save 15%". */
  nudge?: string;
  /** 0..1 progress toward the threshold; drives an optional progress bar. */
  progress?: number;
  /** Order savings in cents when applied. Omit for non-monetary perks (free
   * shipping, a free gift) — those render as an applied perk with no amount. */
  savings?: number;
}

/** Add a product: a wine, a merch variation, a fixed bundle or an event ticket
 * (`ticketAddInput` from `/events` builds a ticket's). A quantity
 * delta: an equal add joins the line. `kind` may be left out. */
export interface AddToCartInput {
  kind?: 'product';
  productId: string;
  /** Canonical purchasable unit id. Required by the public storefront API adapter. */
  purchaseOptionId?: string;
  variantId?: string;
  sku?: string;
  quantity?: number;
  /** An event ticket's event, captioned on the line at once. */
  event?: CartLineEvent;
  display?: {
    title?: string;
    /** The price in cents before promotions, also for a member: the one the page
     * shows this customer. The cart's answer replaces it. Leave it out when it
     * isn't known; the line then waits for that answer. */
    unitPrice?: number;
    imageUrl?: string;
    /** A fixed bundle's wines, captioned on the line at once (before the
     * platform's own list arrives). Omit for any other product. */
    components?: CartLineComponent[];
  };
}

/** One candidate of a configured bundle and how many units of it, as the
 * platform takes it (`resolveBundleChoices` builds these from a site's picks). */
export interface BundleChoice {
  candidateVariationId: string;
  units: number;
}

/** Add one gift card. Every add is a new card on its own line (never merged),
 * its quantity fixed at 1. The adapter mints the platform's `idempotencyKey`
 * once per add, so a retry of that add answers the same card. */
export interface GiftCardAddInput {
  kind: 'gift-card';
  /** The gift-card product's platform id (`StorefrontProduct.id`), not its slug. */
  productId: string;
  /** One of the product's `purchase.amountsCents` (`checkGiftCardAmount`). */
  amountCents: number;
  recipientEmail: string;
  /** 1 to `purchase.messageMaxLength` (500) characters. */
  message?: string;
  /** The product's slug, for the cart line and the add-to-cart event. */
  productSlug?: string;
  display?: {
    title?: string;
    imageUrl?: string;
  };
}

/** Add a configured (pick-your-own) bundle with the shopper's choice. A
 * quantity delta: the same choice added again joins its line. */
export interface ConfiguredBundleAddInput {
  kind: 'configured-bundle';
  /** The bundle's own variation id. */
  productVariationId: string;
  /** From `resolveBundleChoices`. */
  choices: BundleChoice[];
  /** Always empty today: the public API offers no modifiers. */
  modifierIds?: string[];
  /** The unit price the shopper was shown. The platform adds the bundle at its
   * own price even when that is another. */
  expectedUnitPriceCents?: number;
  quantity?: number;
  /** The bundle's slug, for the cart line and the add-to-cart event. */
  productSlug?: string;
  display?: {
    title?: string;
    /** The bundle's price for these choices in cents, before promotions. */
    unitPrice?: number;
    imageUrl?: string;
    /** The chosen wines, captioned on the line until the platform's own list arrives. */
    components?: CartLineComponent[];
  };
}

/** Every cart add, tagged by `kind`. A product add may leave `kind` out. */
export type CartAddInput = AddToCartInput | GiftCardAddInput | ConfiguredBundleAddInput;

/** An add's answer: the cart after it, and the platform's id for the line the
 * add wrote. */
export interface CartAddResult extends CartSnapshot {
  addedLineId?: string;
}

/** What the cart store hands an adapter's `createCheckout`: the visitor's
 * stored last touch. */
export interface CreateCheckoutInput {
  /** The touch's UTMs, also appended to the checkout URL. Kept for adapters
   * written before 0.15.0, which read only this. */
  utm?: UtmParams;
  /** The whole stored touch (since 0.15.0): UTMs, referrer hostname, ad click
   * network, landing path. The Storefront API adapter records it on the order
   * as `attribution` (`checkoutAttributionOf`). */
  acquisition?: Acquisition;
}

/** Items in the signed-in customer's own cart on the store, apart from this one. */
export interface SavedCart {
  itemCount: number;
  /** The cart page on the store's host. */
  url: string;
}

export interface CartAdapter {
  /** Cart lines only. Adapters that implement `getPromotions` leave
   * `promotions` off the snapshot; the store quotes them lazily. */
  getCart(signal?: AbortSignal): Promise<CartSnapshot>;
  /** Order-level promotions for the current cart, fetched on demand (only
   * while the cart sheet is open and the cart has lines). Optional: an adapter
   * without it may still carry `promotions` on the cart `getCart` returns. */
  getPromotions?(signal?: AbortSignal): Promise<CartPromotionView[]>;
  /** The same quote with its amounts. The store reads this one when an adapter
   * has both. */
  getQuote?(signal?: AbortSignal): Promise<CartQuote>;
  /** A write that was stored while the cart could not be read after it rejects
   * with `CartUnreadError` (`updateItem` and `removeItem` too). */
  addItem(input: CartAddInput): Promise<CartAddResult>;
  updateItem(lineId: string, quantity: number): Promise<CartSnapshot>;
  removeItem(lineId: string): Promise<CartSnapshot>;
  /** Writes a quantity (0 removes the line) without reading the cart. The store
   * uses it instead of `updateItem` and `removeItem`, and reads the cart once
   * after the last change. */
  writeQuantity?(lineId: string, quantity: number): Promise<void>;
  createCheckout(input?: CreateCheckoutInput): Promise<{ url: string }>;
  /** The customer's saved cart; `null` when there is nothing to show. */
  getSavedCart?(): Promise<SavedCart | null>;
}

export class CartRequestError extends Error {
  readonly code: CartErrorCode;
  readonly status?: number;
  readonly recoverable: boolean;
  readonly quantityLimit?: CartQuantityLimit;
  readonly reason?: string;
  readonly refusal?: CartRefusal;
  readonly isTechnical?: true;

  constructor(payload: CartErrorPayload) {
    super(payload.message);
    this.name = 'CartRequestError';
    this.code = payload.code;
    this.status = payload.status;
    this.recoverable = payload.recoverable ?? true;
    this.quantityLimit = payload.quantityLimit;
    this.reason = payload.reason;
    this.refusal = payload.refusal;
    this.isTechnical = payload.isTechnical;
  }
}

/** The write was stored, but the cart could not be read after it. The cart store
 * keeps the change and never sends it again. */
export class CartUnreadError extends CartRequestError {
  /** The platform's id for the line an add wrote. */
  readonly lineId?: string;

  constructor(lineId?: string) {
    super({ code: 'cart_unavailable', message: 'The cart could not be read.' });
    this.name = 'CartUnreadError';
    this.lineId = lineId;
  }
}

/** A change that failed without a text from the store for the shopper. */
export const CHANGE_NOT_SAVED = "This change wasn't saved. Try again.";

export function toCartErrorPayload(error: unknown): CartErrorPayload {
  if (error instanceof CartRequestError) {
    return {
      code: error.code,
      message: error.message,
      status: error.status,
      recoverable: error.recoverable,
      quantityLimit: error.quantityLimit,
      ...(error.reason === undefined ? {} : { reason: error.reason }),
      ...(error.refusal === undefined ? {} : { refusal: error.refusal }),
    };
  }

  return {
    code: 'cart_request_failed',
    message: error instanceof Error ? error.message : 'Cart request failed',
    recoverable: true,
  };
}
