// The platform's names for cart lines, as far as the product read lets the kit
// compose them before the cart read returns. Internal to /pdp.
import type { StorefrontProduct, StorefrontProductVariation } from '../storefront-api/products.js';
import type { CartProductSeed } from './purchase-panel-state.js';

// The platform's separator between a product name and a variation's label in a
// composed line name (its LINE_NAME_SEPARATOR): an em dash with spaces.
export const LINE_NAME_SEPARATOR = ' — ';

/** A bundle component's name the way the platform composes a line named by its
 * variation's title: `<product> — <title>` ("Syrah — Magnum"), or the product
 * name alone when the variation has no title. The product read does not carry
 * a variation's unit, so a row the platform names by its unit
 * (`<product> <unitName>`) is captioned by its title until the add is
 * answered and the cart store takes the platform's caption. */
export function bundleComponentTitle(productName: string, variationTitle: string | null): string {
  const name = productName.trim();
  const title = variationTitle?.trim() ?? '';
  return title === '' ? name : `${name}${LINE_NAME_SEPARATOR}${title}`;
}

export function hasOptionValues(variation: StorefrontProductVariation): boolean {
  return (variation.optionValues?.length ?? 0) > 0;
}

// Label precedence: unitName first — wines carry title "750" but unitName
// "750 mL bottle". Only an option variation (non-empty optionValues) falls
// back to the option-derived title ("Navy + Mesh"), then the explicit title;
// every other variation keeps the unitName-only label.
export function variationLabel(variation: StorefrontProductVariation): string | undefined {
  return hasOptionValues(variation)
    ? (variation.unitName ?? variation.derivedTitle ?? variation.title)
    : variation.unitName;
}

// Optimistic cart-line title. A product with options gets its variation label
// appended ("Anniversary Logo Hat — Black"), byte for byte the
// platform's storedName, so the line says which one was added and does not
// change when the cart read returns; every other product keeps the bare
// product title, exactly as before (docs/storefront-api-pdp-modifications.md §M1a).
export function cartLineTitle(productTitle: string, variation: StorefrontProductVariation): string {
  if (!hasOptionValues(variation)) return productTitle;
  const label = variationLabel(variation);
  return label ? `${productTitle}${LINE_NAME_SEPARATOR}${label}` : productTitle;
}

/** A gift card's or a configured bundle's line title: the platform names
 * these lines by the product's own name (every cart read says so), so the add
 * and its views do too; the seed's title only when the product has none. A
 * product or fixed bundle keeps the CMS title (`buildStorefrontCartProduct`). */
export function platformTitle(seed: CartProductSeed, product: StorefrontProduct): string {
  return product.name.trim() === '' ? seed.title : product.name;
}
