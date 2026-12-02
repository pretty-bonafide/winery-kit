// Functional core: the `product_added_to_cart` event an add reports, for any
// kind of add. `useAddToCart` sends it after a successful add; a page that adds
// through `cartStore` itself (no React) sends the same one with `track`.
import type { CartAddInput } from '../cart/cart-types.js';
import type { ProductAddedToCartInput } from './core.js';

/** The event for a successful add. Its product is the storefront slug: a
 * product add's `productId`, a gift card's or a configured bundle's
 * `productSlug` (no slug, no event: null). A gift card reports its amount and a
 * quantity of 1; a configured bundle its shown unit price, else the expected
 * one. */
export function productAddedToCartEvent(input: CartAddInput): ProductAddedToCartInput | null {
  switch (input.kind) {
    case 'gift-card':
      return input.productSlug
        ? {
            type: 'product_added_to_cart',
            productSlug: input.productSlug,
            productName: input.display?.title,
            priceCents: input.amountCents,
            quantity: 1,
          }
        : null;
    case 'configured-bundle':
      return input.productSlug
        ? {
            type: 'product_added_to_cart',
            productSlug: input.productSlug,
            productName: input.display?.title,
            priceCents: input.display?.unitPrice ?? input.expectedUnitPriceCents,
            quantity: input.quantity ?? 1,
          }
        : null;
    default:
      return {
        type: 'product_added_to_cart',
        productSlug: input.productId,
        productName: input.display?.title,
        priceCents: input.display?.unitPrice,
        quantity: input.quantity ?? 1,
      };
  }
}
