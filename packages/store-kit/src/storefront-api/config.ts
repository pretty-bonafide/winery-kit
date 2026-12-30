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
   * (`customPricesEnabled`). It holds for the whole page as soon as one panel,
   * card or `useCustomerSession()` on it has it, in whatever order they start: put
   * it in the one value they all share. */
  showCustomerPrices?: boolean;
}

export function isStorefrontApiConfig(
  value: Partial<StorefrontApiConfig> | undefined,
): value is StorefrontApiConfig {
  return Boolean(value?.baseUrl && value?.publishableKey);
}
