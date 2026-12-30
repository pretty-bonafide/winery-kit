import type { ButtonHTMLAttributes, MouseEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';
import type { AddToCartInput, CartAddInput, CartErrorPayload } from '../cart/cart-types.js';
import { sameCartLineForAdd } from '../cart/optimistic.js';
import type { ViewedProduct } from '../pdp/viewed-product.js';
import { cardProductView } from './product-view.js';
import { useAddToCart } from './use-add-to-cart.js';
import { useCartLineQuantity } from './use-cart-line-quantity.js';
import { useCartStore } from './use-cart-store.js';
import { useVariationCommerce } from './use-customer-commerce.js';
import type { CustomerPriceResult } from './use-customer-price.js';
import { useProductView } from './use-product-view.js';

export interface PurchaseActionLabels {
  add: string;
  adding: string;
  added: string;
  checking: string;
  retry: string;
  unavailable: string;
}

export interface PurchaseActionIdentity {
  productId?: string;
  purchaseOptionId?: string;
  sku?: string;
  variantId?: string;
}

export type PurchaseActionState =
  | 'idle'
  | 'checking'
  | 'adding'
  | 'added'
  | 'error'
  | 'unavailable';

export type PurchaseActionDisabledReason =
  | 'hydrating'
  | 'disabled'
  | 'policy-pending'
  | 'missing-input'
  | 'cart-unconfigured'
  | 'commerce-loading'
  | 'unavailable'
  | 'adding'
  | null;

export type PurchaseActionPolicy =
  | {
      /** The action hook owns the customer-commerce availability check. Use for
       * simple list/card buttons that do not already have a richer state
       * machine. It checks a product add's variation only: a gift card or a
       * configured bundle has no such check, so pass `resolved` for those. */
      kind: 'resolve-commerce';
    }
  | {
      /** A parent controller already resolved the customer-aware commerce
       * policy. Use for PDP panels so one state machine owns allocations,
       * restricted/by-request states, format selection, and degradation. */
      kind: 'resolved';
      canPurchase: boolean;
      /** Product/customer policy is still loading. The button stays disabled
       * but keeps the optimistic add label instead of flipping to unavailable. */
      pending?: boolean;
    };

export interface UsePurchaseActionOptions {
  /** Normalized cart input, of any kind (`planCartAdd` builds one). Presentation
   * code may source this from a CMS seed, PDP panel state, or another
   * page-model adapter, but the action policy stays here. */
  input?: CartAddInput | null;
  /** External product-state gate from the caller, e.g. an intentionally disabled
   * row or PDP state-machine result. */
  disabled?: boolean;
  /** Label for explicit disabled / unavailable states. */
  disabledLabel?: string;
  labels?: Partial<PurchaseActionLabels>;
  /** Override the identity used for in-cart matching. Defaults to a product
   * add's `input`. Without it a configured bundle counts the line with its
   * choice (`sameCartLineForAdd`), and a gift card is never in the cart (each
   * card is a line of its own). */
  identity?: PurchaseActionIdentity;
  /** What `useCustomerPrice` gave this card: the add then hands the drawer the
   * price the customer sees. `product_viewed` keeps the price of `input`. */
  customerPrice?: Pick<CustomerPriceResult, 'priceAdd'>;
  /** Override the variation id used for customer-commerce checks. Defaults to a
   * product add's `input.purchaseOptionId ?? input.variantId` (none for other
   * kinds). */
  variationId?: string;
  /** The product this card shows, for `product_viewed` while it has no `input`:
   * a card whose product is added on its own page (a gift card, a configured
   * bundle) or not sold here. `planCardPurchase` gives it. Ignored once there
   * is an `input`, which reports itself. */
  viewedProduct?: ViewedProduct;
  /** Customer-aware purchase policy. Defaults to `resolve-commerce`, which
   * makes this hook perform the same availability checks for simple buttons that
   * the PDP state machine performs before passing `resolved` policy here. */
  policy?: PurchaseActionPolicy;
  quantityLabel?: (quantity: number) => string;
}

export interface PurchaseActionResult {
  disabled: boolean;
  disabledReason: PurchaseActionDisabledReason;
  error: CartErrorPayload | null;
  isAdding: boolean;
  isChecking: boolean;
  isUnavailable: boolean;
  label: string;
  quantityInCart: number;
  quantityLabel: string | null;
  state: PurchaseActionState;
  status: PurchaseActionState;
  submit: () => void;
  getButtonProps: (
    props?: ButtonHTMLAttributes<HTMLButtonElement>,
  ) => ButtonHTMLAttributes<HTMLButtonElement>;
  /** Attach to the element that shows this wine (the card). `product_viewed`
   * (surface `card`) fires once half of it has been on screen and `input` is
   * set; a card with no attached element never reports a view. */
  viewRef: (node: Element | null) => void;
}

const DEFAULT_LABELS: PurchaseActionLabels = {
  add: 'ADD TO CART',
  adding: 'ADDING',
  added: 'ADDED',
  checking: 'CHECKING',
  retry: 'TRY AGAIN',
  unavailable: 'UNAVAILABLE',
};

export function usePurchaseAction(options: UsePurchaseActionOptions): PurchaseActionResult {
  const {
    disabled = false,
    disabledLabel,
    identity,
    input,
    policy = { kind: 'resolve-commerce' },
    quantityLabel = (quantity) => `${quantity} in cart`,
  } = options;
  const labels = {
    ...DEFAULT_LABELS,
    ...options.labels,
    ...(disabledLabel ? { unavailable: disabledLabel } : null),
  };
  const [isHydrated, setIsHydrated] = useState(false);
  const resolvesCommerce = policy.kind === 'resolve-commerce';

  const { addToCart, error, isAdding, isConfigured, isSigningOut, status } = useAddToCart(
    input ?? undefined,
  );
  const productInput = input && isProductAdd(input) ? input : null;
  const variationId =
    options.variationId ?? productInput?.purchaseOptionId ?? productInput?.variantId;
  const { availability, commerce } = useVariationCommerce(
    isHydrated && resolvesCommerce ? variationId : undefined,
  );
  const productQuantity = useCartLineQuantity(identity ?? productInput ?? {});
  const configuredQuantity = useConfiguredBundleQuantity(
    !identity && input?.kind === 'configured-bundle' ? input : null,
  );
  const quantityInCart = configuredQuantity ?? productQuantity;
  const viewRef = useProductView(cardProductView(input, options.viewedProduct));
  const expectsCommerceCheck = Boolean(
    isHydrated && resolvesCommerce && variationId && commerce.variationIds.includes(variationId),
  );
  const isChecking = expectsCommerceCheck && commerce.isLoading && commerce.availability === null;
  const isMissingAvailability =
    expectsCommerceCheck && commerce.availability !== null && !availability;
  const resolvedPolicyUnavailable =
    policy.kind === 'resolved' && !policy.pending && !policy.canPurchase;
  const isUnavailable = resolvesCommerce
    ? isMissingAvailability ||
      Boolean(
        availability &&
          (!availability.canAddToCart ||
            availability.permission !== 'purchase' ||
            availability.quantityLimit?.available === 0),
      )
    : resolvedPolicyUnavailable;
  const disabledReason = resolveDisabledReason({
    disabled,
    input: input ?? null,
    isAdding,
    isChecking,
    isConfigured,
    isHydrated,
    isSigningOut,
    isUnavailable,
    policyPending: policy.kind === 'resolved' && Boolean(policy.pending),
  });
  const isDisabled = disabledReason !== null;
  const actionState = resolveState({ isAdding, isChecking, isUnavailable, status });
  const label = resolveLabel({
    disabled,
    disabledReason,
    labels,
    state: actionState,
  });

  function submit() {
    if (isDisabled || !input) return;
    void addToCart(options.customerPrice?.priceAdd(input) ?? input);
  }

  useEffect(() => {
    setIsHydrated(true);
  }, []);

  function getButtonProps(props: ButtonHTMLAttributes<HTMLButtonElement> = {}) {
    const { disabled: callerDisabled, onClick, type, ...rest } = props;
    const buttonDisabled = Boolean(callerDisabled) || isDisabled;

    return {
      ...rest,
      'aria-busy': isAdding || isChecking || undefined,
      'data-purchase-action-state': actionState,
      disabled: buttonDisabled,
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        onClick?.(event);
        if (event.defaultPrevented || buttonDisabled) return;
        submit();
      },
      type: type ?? 'button',
    };
  }

  return {
    disabled: isDisabled,
    disabledReason,
    error,
    isAdding,
    isChecking,
    isUnavailable,
    label,
    quantityInCart,
    quantityLabel: quantityInCart > 0 ? quantityLabel(quantityInCart) : null,
    state: actionState,
    status: actionState,
    submit,
    getButtonProps,
    viewRef,
  };
}

function isProductAdd(input: CartAddInput): input is AddToCartInput {
  return input.kind !== 'gift-card' && input.kind !== 'configured-bundle';
}

/** How many of a configured bundle, with this choice, the cart holds; null when
 * `input` is not one (the product count applies). */
function useConfiguredBundleQuantity(
  input: Extract<CartAddInput, { kind: 'configured-bundle' }> | null,
): number | null {
  const { cart } = useCartStore();
  return useMemo(
    () =>
      input
        ? (cart?.lines ?? []).reduce(
            (total, line) => (sameCartLineForAdd(line, input) ? total + line.quantity : total),
            0,
          )
        : null,
    [cart?.lines, input],
  );
}

function resolveDisabledReason({
  disabled,
  input,
  isAdding,
  isChecking,
  isConfigured,
  isHydrated,
  isSigningOut,
  isUnavailable,
  policyPending,
}: {
  disabled: boolean;
  input: CartAddInput | null;
  isAdding: boolean;
  isChecking: boolean;
  isConfigured: boolean;
  isHydrated: boolean;
  isSigningOut: boolean;
  isUnavailable: boolean;
  policyPending: boolean;
}): PurchaseActionDisabledReason {
  if (!isHydrated) return 'hydrating';
  if (disabled) return 'disabled';
  if (policyPending) return 'policy-pending';
  if (!input) return 'missing-input';
  if (!isConfigured) return 'cart-unconfigured';
  if (isAdding) return 'adding';
  if (isChecking) return 'commerce-loading';
  if (isUnavailable) return 'unavailable';
  // Who the customer is, is about to change; the label stays.
  if (isSigningOut) return 'policy-pending';
  return null;
}

function resolveState({
  isAdding,
  isChecking,
  isUnavailable,
  status,
}: {
  isAdding: boolean;
  isChecking: boolean;
  isUnavailable: boolean;
  status: string;
}): PurchaseActionState {
  if (isAdding) return 'adding';
  if (isChecking) return 'checking';
  if (isUnavailable) return 'unavailable';
  if (status === 'added' || status === 'error') return status;
  return 'idle';
}

function resolveLabel({
  disabled,
  disabledReason,
  labels,
  state,
}: {
  disabled: boolean;
  disabledReason: PurchaseActionDisabledReason;
  labels: PurchaseActionLabels;
  state: PurchaseActionState;
}) {
  if (disabled) return labels.unavailable;
  if (disabledReason === 'hydrating' || disabledReason === 'policy-pending') return labels.add;
  if (disabledReason === 'cart-unconfigured' || state === 'checking') return labels.checking;
  if (disabledReason === 'missing-input' || state === 'unavailable') return labels.unavailable;
  if (state === 'adding') return labels.adding;
  if (state === 'added') return labels.added;
  if (state === 'error') return labels.retry;
  return labels.add;
}
