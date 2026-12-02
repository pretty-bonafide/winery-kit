// Pure core of product_viewed: what each surface reports, and whether a view is
// due. No React, no observer, no tracker — use-product-view.ts is the shell.
import type { ProductViewedInput } from '../analytics/core.js';
import type { CartAddInput } from '../cart/cart-types.js';
import type { CartProductSeed, ResolvedCartProduct } from '../pdp/purchase-panel-state.js';
import type { ViewedProduct } from '../pdp/viewed-product.js';

/**
 * The view a PDP purchase panel reports, or null while its product read is
 * pending (or when there is no slug to report). The resolved cart input's
 * productId is the storefront slug, and its price the view's. A product read
 * with no cart input (a gift card, a configured bundle, not sold here, no
 * priced variation) reports the read's `viewedProduct`: its slug, and a
 * configured bundle's base price or the default variation's (none for a gift
 * card). With no read either, it falls back to the CMS join key.
 */
export function panelProductView({
  resolution,
  slug,
  cartSeed,
}: {
  resolution: ResolvedCartProduct | null;
  slug?: string;
  cartSeed: CartProductSeed;
}): ProductViewedInput | null {
  if (resolution === null) return null;
  const { cartProduct, viewedProduct } = resolution;
  const productSlug = cartProduct?.productId ?? viewedProduct?.productSlug ?? slug ?? cartSeed.slug;
  if (!productSlug) return null;
  return {
    type: 'product_viewed',
    surface: 'page',
    productSlug,
    productName: cartSeed.title,
    priceCents: cartProduct ? cartProduct.display?.unitPrice : viewedProduct?.priceCents,
  };
}

/** The view a product card reports for its add-to-cart input, or null until
 * that input has resolved. Its product is the storefront slug: a product add's
 * `productId`, a gift card's or a configured bundle's `productSlug` (none, no
 * view), with the price `product_added_to_cart` would report. A card with no
 * input reports `viewedProduct` when it has one (`planCardPurchase` gives it). */
export function cardProductView(
  input: CartAddInput | null | undefined,
  viewedProduct?: ViewedProduct,
): ProductViewedInput | null {
  if (!input) {
    return viewedProduct
      ? cardView(viewedProduct.productSlug, viewedProduct.productName, viewedProduct.priceCents)
      : null;
  }
  switch (input.kind) {
    case 'gift-card':
      return input.productSlug
        ? cardView(input.productSlug, input.display?.title, input.amountCents)
        : null;
    case 'configured-bundle':
      return input.productSlug
        ? cardView(
            input.productSlug,
            input.display?.title,
            input.display?.unitPrice ?? input.expectedUnitPriceCents,
          )
        : null;
    default:
      return input.productId
        ? cardView(input.productId, input.display?.title, input.display?.unitPrice)
        : null;
  }
}

function cardView(
  productSlug: string,
  productName: string | undefined,
  priceCents: number | undefined,
): ProductViewedInput {
  return { type: 'product_viewed', surface: 'card', productSlug, productName, priceCents };
}

/** The view to emit now: one per mount, once the product is both seen and
 * resolved. */
export function productViewToEmit({
  view,
  seen,
  emitted,
}: {
  view: ProductViewedInput | null;
  seen: boolean;
  emitted: boolean;
}): ProductViewedInput | null {
  return view !== null && seen && !emitted ? view : null;
}
