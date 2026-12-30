// Configuration is injected by the consuming site (imperative shell): sites
// read PUBLIC_PG_STOREFRONT_API_URL / PUBLIC_PG_PUBLISHABLE_KEY from their own
// env and pass a StorefrontApiConfig into the kit's clients. The kit never
// reads environment variables itself.
export interface StorefrontApiConfig {
  baseUrl: string;
  publishableKey: string;
  /** The site shows customers their own prices. Leave it out until it does: no
   * price then waits for the sign-in or is asked for, whatever the winery has
   * switched on. With it, the store's session answer decides
   * (`customPricesEnabled`). Put it in the one value all islands share: the one
   * that starts the page's session read settles it for the whole page, and an
   * island that says otherwise follows, with a warning in the console. */
  showCustomerPrices?: boolean;
}

export function isStorefrontApiConfig(
  value: Partial<StorefrontApiConfig> | undefined,
): value is StorefrontApiConfig {
  return Boolean(value?.baseUrl && value?.publishableKey);
}
