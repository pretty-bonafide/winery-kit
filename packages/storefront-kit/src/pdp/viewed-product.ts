// Functional core: what `product_viewed` reports for a product the page read,
// whatever the store sells it as. A product with an add reports the add's
// price; one that needs the shopper's input, or is not sold here, still
// reports that it was seen. Internal to /pdp; the type is public.
import type { StorefrontProduct } from '../storefront-api/products.js';
import { cartLineTitle } from './line-names.js';
import type { CartProductSeed } from './purchase-panel-state.js';

/** The product a view reports: its storefront slug, the CMS title (with the
 * default variation's label for a product with options, as its cart line),
 * and its price in cents: the default variation's, a configured bundle's base
 * price, none for a gift card (its amount is the shopper's to choose). */
export interface ViewedProduct {
  productSlug: string;
  productName: string;
  priceCents?: number;
}

export function viewedProductOf(seed: CartProductSeed, product: StorefrontProduct): ViewedProduct {
  const variation = product.defaultVariation;
  const priceCents = viewedPriceOf(product);
  return {
    productSlug: product.slug,
    productName: variation ? cartLineTitle(seed.title, variation) : seed.title,
    ...(priceCents === undefined ? {} : { priceCents }),
  };
}

function viewedPriceOf(product: StorefrontProduct): number | undefined {
  switch (product.purchase?.kind) {
    case 'gift-card':
      return undefined;
    case 'configured-bundle':
      return product.purchase.basePriceCents;
    default:
      return product.defaultVariation?.price;
  }
}
