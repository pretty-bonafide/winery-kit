// Functional core: what a page's buy button adds, for every way the store sells
// a product. The page holds the CMS seed; the island reads the storefront
// product in the browser (RULES.md Rule 1) and, for a gift card or a
// pick-your-own bundle, has the shopper's order. `planCartAdd` turns the three
// into the cart's add (`CartAddInput`) or says, typed, why there is none.
//
// Nothing here substitutes: an amount the gift card does not sell, or a wine
// the bundle does not offer, is refused (`checkGiftCardAmount`,
// `resolveBundleChoices`), never swapped for another. The platform still
// decides the add, and its refusal's message is shown as given.
import { z } from 'zod';
import {
  type BundleChoicesRefusal,
  type BundlePick,
  resolveBundleChoices,
} from '../cart/bundle-choices.js';
import type {
  AddToCartInput,
  BundleChoice,
  CartAddInput,
  CartLineComponent,
  ConfiguredBundleAddInput,
  GiftCardAddInput,
} from '../cart/cart-types.js';
import { checkGiftCardAmount } from '../cart/gift-card-amount.js';
import type {
  StorefrontConfiguredBundlePurchase,
  StorefrontGiftCardPurchase,
  StorefrontProduct,
  StorefrontPurchase,
} from '../storefront-api/products.js';
import { bundleComponentTitle, platformTitle } from './line-names.js';
import { buildStorefrontCartProduct, type CartProductSeed } from './purchase-panel-state.js';
import { type ViewedProduct, viewedProductOf } from './viewed-product.js';

/** The gift card the shopper asked for. Text is trimmed; an empty message is
 * no message. */
export interface GiftCardOrder {
  kind: 'gift-card';
  /** One of the product's `purchase.amountsCents`. */
  amountCents: number;
  /** Required: the card is emailed to it. */
  recipientEmail: string;
  /** Up to the product's `purchase.messageMaxLength` characters. */
  message?: string;
}

/** The wines the shopper picked for a configured (pick-your-own) bundle. */
export interface ConfiguredBundleOrder {
  kind: 'configured-bundle';
  /** Each wine by its storefront product slug (the CMS join key), and how many units. */
  picks: readonly BundlePick[];
  /** The unit price the page showed (a CMS price). Without one, the price the
   * kit computes from the bundle (`basePriceCents` plus upcharges). Either way
   * the platform refuses the add (`price_changed`) if it would charge another. */
  expectedUnitPriceCents?: number;
}

/** What the shopper chose, for a product that needs a choice to be added. */
export type CartAddOrder = GiftCardOrder | ConfiguredBundleOrder;

/** One thing wrong with a gift-card order. */
export type GiftCardOrderIssue =
  | {
      field: 'amountCents';
      reason: 'amount-not-offered';
      amountCents: number;
      /** The amounts the card is sold for. */
      amountsCents: number[];
    }
  | { field: 'recipientEmail'; reason: 'missing' | 'invalid' }
  | { field: 'message'; reason: 'too-long'; length: number; maxLength: number };

/** Why a page has nothing to add. None carries shopper copy: the site words it. */
export type CartAddProblem =
  /** The storefront product could not be read (network, 404, origin allowlist). */
  | { kind: 'product-unread'; slug?: string }
  /** The store does not sell it here (a reservation, a ticket, on premise only). */
  | { kind: 'not-sold-here'; cause: 'reservation' | 'ticket' | 'on_premise_only' }
  /** A gift card or a configured bundle, planned with no order: it needs the
   * shopper's input first (a card's list button sends them to its page). */
  | { kind: 'needs-order'; purchase: 'gift-card' | 'configured-bundle' }
  /** The order is for another kind of product than the read says this is
   * (`purchase` absent: the read carried no descriptor). */
  | {
      kind: 'order-mismatch';
      order: CartAddOrder['kind'];
      purchase?: StorefrontPurchase['kind'];
    }
  /** No variation to add: no priced default variation (a product, a fixed
   * bundle), or no variation at all (a configured bundle). */
  | { kind: 'no-sellable-variation' }
  /** Every issue with the gift-card order, in field order. */
  | { kind: 'gift-card-order-refused'; issues: GiftCardOrderIssue[] }
  /** The picks do not fit the bundle's choice groups. */
  | { kind: 'bundle-choices-refused'; refusal: BundleChoicesRefusal };

export type CartAddPlan<Input extends CartAddInput = CartAddInput> =
  | { ok: true; input: Input }
  | { ok: false; problem: CartAddProblem };

export interface CartAddPlanInput {
  /** The CMS display seed: the join key, the line's title, an image fallback. */
  seed: CartProductSeed;
  /** The storefront product read, or null when it failed. */
  product: StorefrontProduct | null;
  /** The shopper's choice, for a gift card or a configured bundle. */
  order?: CartAddOrder;
}

/** The cart add for a product, by how the store sells it (`product.purchase`,
 * which only the product DETAIL read carries: no descriptor plans as a product):
 *
 * - a product (or no descriptor) adds its default variation, exactly as
 *   `buildStorefrontCartProduct`; a fixed bundle too, with its wines captioned;
 * - a gift card needs a `gift-card` order: the amount must be one the card
 *   sells, the recipient email present and well formed, the message within the
 *   card's limit;
 * - a configured bundle needs a `configured-bundle` order whose picks fit its
 *   choice groups (`resolveBundleChoices`);
 * - a product not sold here, or not read, has nothing to add. */
export function planCartAdd(
  input: CartAddPlanInput & { order: GiftCardOrder },
): CartAddPlan<GiftCardAddInput>;
export function planCartAdd(
  input: CartAddPlanInput & { order: ConfiguredBundleOrder },
): CartAddPlan<ConfiguredBundleAddInput>;
export function planCartAdd(
  input: CartAddPlanInput & { order?: undefined },
): CartAddPlan<AddToCartInput>;
export function planCartAdd(input: CartAddPlanInput): CartAddPlan;
export function planCartAdd({ seed, product, order }: CartAddPlanInput): CartAddPlan {
  if (!product) return refuse({ kind: 'product-unread', slug: seed.slug });
  const { purchase } = product;
  if (purchase?.kind === 'not-sold-here') {
    return refuse({ kind: 'not-sold-here', cause: purchase.cause });
  }

  if (purchase?.kind === 'gift-card') {
    if (!order) return refuse({ kind: 'needs-order', purchase: purchase.kind });
    if (order.kind !== 'gift-card') return mismatch(order, purchase);
    return planGiftCard(seed, product, purchase, order);
  }
  if (purchase?.kind === 'configured-bundle') {
    if (!order) return refuse({ kind: 'needs-order', purchase: purchase.kind });
    if (order.kind !== 'configured-bundle') return mismatch(order, purchase);
    return planConfiguredBundle(seed, product, purchase, order);
  }

  if (order) return mismatch(order, purchase);
  const productAdd = buildStorefrontCartProduct(seed, product);
  return productAdd ? { ok: true, input: productAdd } : refuse({ kind: 'no-sellable-variation' });
}

/** What a product card's buy button does with a product: add it (a product, a
 * fixed bundle), send the shopper to its page to choose (a gift card, a
 * configured bundle), say it is not sold here, or show it unavailable. Every
 * arm for a product that was read carries `viewedProduct`, for the card's
 * `product_viewed` when it has no add (`usePurchaseAction`'s `viewedProduct`). */
export type CardPurchase = (
  | { kind: 'add'; input: AddToCartInput }
  | { kind: 'open-product-page'; purchase: 'gift-card' | 'configured-bundle' }
  | { kind: 'not-sold-here'; cause: 'reservation' | 'ticket' | 'on_premise_only' }
  | { kind: 'unavailable'; problem: CartAddProblem }
) & { viewedProduct?: ViewedProduct };

/** The card's action for a product read (`planCartAdd` with no order).
 *
 * It needs the product DETAIL read (`fetchStorefrontProductBySlug`): only that
 * read carries `purchase`. A product from the catalog list read has none, and
 * no descriptor plans as a product (the 0.9 behaviour, kept), so a gift card or
 * a configured bundle from the list read would plan `add`. */
export function planCardPurchase(
  seed: CartProductSeed,
  product: StorefrontProduct | null,
): CardPurchase {
  const viewed = product ? { viewedProduct: viewedProductOf(seed, product) } : {};
  const plan = planCartAdd({ seed, product });
  if (plan.ok) return { kind: 'add', input: plan.input, ...viewed };
  const { problem } = plan;
  switch (problem.kind) {
    case 'needs-order':
      return { kind: 'open-product-page', purchase: problem.purchase, ...viewed };
    case 'not-sold-here':
      return { kind: 'not-sold-here', cause: problem.cause, ...viewed };
    default:
      return { kind: 'unavailable', problem, ...viewed };
  }
}

// The platform checks a gift card's `recipientEmail` with zod's `z.email()`;
// the same check here makes an address it would refuse a field issue, not an
// `invalid_input` refusal after the add.
const RECIPIENT_EMAIL = z.email();

/** A gift-card order's recipient email and message, checked before any store
 * read (a site's form), by the rules `planCartAdd` applies: both trimmed, the
 * email required and passing zod's `z.email()` (the platform's own check), the
 * message no longer than `messageMaxLength` when given (the product read's
 * `purchase.messageMaxLength`; without it the length is not checked). Every
 * issue, in field order; none when the fields are fine. The amount is checked
 * against the product (`checkGiftCardAmount`). */
export function checkGiftCardOrderFields(
  order: Pick<GiftCardOrder, 'recipientEmail' | 'message'>,
  options: { messageMaxLength?: number } = {},
): Extract<GiftCardOrderIssue, { field: 'recipientEmail' | 'message' }>[] {
  const issues: Extract<GiftCardOrderIssue, { field: 'recipientEmail' | 'message' }>[] = [];
  const recipientEmail = order.recipientEmail.trim();
  if (recipientEmail === '') {
    issues.push({ field: 'recipientEmail', reason: 'missing' });
  } else if (!RECIPIENT_EMAIL.safeParse(recipientEmail).success) {
    issues.push({ field: 'recipientEmail', reason: 'invalid' });
  }
  const message = order.message?.trim() ?? '';
  const { messageMaxLength } = options;
  if (messageMaxLength !== undefined && message.length > messageMaxLength) {
    issues.push({
      field: 'message',
      reason: 'too-long',
      length: message.length,
      maxLength: messageMaxLength,
    });
  }
  return issues;
}

function planGiftCard(
  seed: CartProductSeed,
  product: StorefrontProduct,
  purchase: StorefrontGiftCardPurchase,
  order: GiftCardOrder,
): CartAddPlan<GiftCardAddInput> {
  const issues: GiftCardOrderIssue[] = [];

  const amount = checkGiftCardAmount(purchase, order.amountCents);
  if (!amount.ok) {
    issues.push({
      field: 'amountCents',
      reason: 'amount-not-offered',
      amountCents: order.amountCents,
      amountsCents: amount.refusal.amountsCents,
    });
  }

  issues.push(...checkGiftCardOrderFields(order, { messageMaxLength: purchase.messageMaxLength }));
  const recipientEmail = order.recipientEmail.trim();
  const message = order.message?.trim() ?? '';

  if (issues.length > 0) return refuse({ kind: 'gift-card-order-refused', issues });
  const imageUrl = product.imageUrl ?? seed.imageUrl;
  return {
    ok: true,
    input: {
      kind: 'gift-card',
      productId: product.id,
      productSlug: product.slug,
      amountCents: order.amountCents,
      recipientEmail,
      ...(message === '' ? {} : { message }),
      display: { title: platformTitle(seed, product), ...(imageUrl ? { imageUrl } : {}) },
    },
  };
}

function planConfiguredBundle(
  seed: CartProductSeed,
  product: StorefrontProduct,
  purchase: StorefrontConfiguredBundlePurchase,
  order: ConfiguredBundleOrder,
): CartAddPlan<ConfiguredBundleAddInput> {
  // The bundle's own variation is its default (the platform prices the bundle
  // from it); without one there is nothing to add, never another variation.
  const productVariationId = product.defaultVariation?.id;
  if (!productVariationId) return refuse({ kind: 'no-sellable-variation' });
  const resolved = resolveBundleChoices(purchase, order.picks);
  if (!resolved.ok) return refuse({ kind: 'bundle-choices-refused', refusal: resolved.refusal });

  const unitPrice = order.expectedUnitPriceCents ?? resolved.expectedUnitPriceCents;
  const components = chosenComponents(purchase, resolved.choices);
  const imageUrl = product.imageUrl ?? seed.imageUrl;
  return {
    ok: true,
    input: {
      kind: 'configured-bundle',
      productVariationId,
      productSlug: product.slug,
      choices: resolved.choices,
      expectedUnitPriceCents: unitPrice,
      quantity: 1,
      display: {
        title: platformTitle(seed, product),
        unitPrice,
        ...(imageUrl ? { imageUrl } : {}),
        ...(components.length > 0 ? { components } : {}),
      },
    },
  };
}

/** The chosen wines as the line's caption names them until the cart read has
 * its own: each candidate's name (with its variation's title, as the platform
 * names the line) and its bottles in ONE bundle (units × the
 * candidate's bottles per unit), in pick order. All or nothing: a candidate
 * without a name or a count leaves the line uncaptioned, never captioned short. */
function chosenComponents(
  purchase: StorefrontConfiguredBundlePurchase,
  choices: readonly BundleChoice[],
): CartLineComponent[] {
  const candidates = purchase.choiceGroups.flatMap((group) => group.candidates);
  const components = choices.map((choice) => {
    const candidate = candidates.find(
      (entry) => entry.candidateVariationId === choice.candidateVariationId,
    );
    return {
      title: candidate ? bundleComponentTitle(candidate.name, candidate.variationTitle) : '',
      quantity: candidate ? choice.units * candidate.quantity : 0,
    };
  });
  return components.every((component) => component.title !== '' && component.quantity >= 1)
    ? components
    : [];
}

function mismatch(order: CartAddOrder, purchase: StorefrontPurchase | undefined): CartAddPlan {
  return refuse({
    kind: 'order-mismatch',
    order: order.kind,
    ...(purchase ? { purchase: purchase.kind } : {}),
  });
}

function refuse(problem: CartAddProblem): { ok: false; problem: CartAddProblem } {
  return { ok: false, problem };
}
