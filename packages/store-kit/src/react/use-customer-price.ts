import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CartAddInput } from '../cart/cart-types.js';
import { type CardPrice, cardPrice, shownPrice } from '../pdp/shown-price.js';
import type { StorefrontApiConfig } from '../storefront-api/config.js';
import type { BasePrice } from '../storefront-api/customer-context.js';
import { customerPriceStore, type PriceKey } from '../storefront-api/customer-price-store.js';
import { CUSTOMER_SESSION_DEADLINE_MS } from '../storefront-api/customer-session-store.js';
import { priceReadOf } from './price-read.js';
import { useCustomerSession } from './use-customer-session.js';

export interface UseCustomerPriceOptions {
  /** The same value the cart uses. Without it the card shows the site's own price. */
  storefrontApi?: StorefrontApiConfig;
  /** The ids of every size the card stands for. `undefined` while the card
   * doesn't know them (its product is still being read, or that read failed):
   * the price then waits, and says that it didn't load after the time limit.
   * `[]` for a list that shows no price itself and only wants
   * `somePricesFailed`. */
  variationIds: readonly string[] | undefined;
}

export interface CustomerPriceResult {
  /** What the card shows. `undefined`: the site's own price, as for every
   * visitor and for a winery without custom prices. */
  shown: CardPrice | undefined;
  /** A card on this page has a price that didn't load: for one message above
   * the list. */
  somePricesFailed: boolean;
  /** Try again: asks for every price on the page that didn't load, in one
   * request. */
  retry: () => void;
  /** The add with the price this customer sees for its size, so that the drawer
   * opens with it, or with none while it isn't known. `usePurchaseAction` does
   * this for a card that passes it `customerPrice`. */
  priceAdd: <Input extends CartAddInput>(input: Input) => Input;
}

/**
 * The price on a list card: the customer's own where the winery has custom
 * prices, by the wine page's rules. Until the page's one session read has
 * answered no card shows an amount; then a visitor sees the site's own price
 * and nothing is asked. `CustomerPrice` (store-ui) draws the result.
 */
export function useCustomerPrice(options: UseCustomerPriceOptions): CustomerPriceResult {
  const { storefrontApi, variationIds } = options;
  const session = useCustomerSession(storefrontApi);
  const { prices, someFailed } = useSyncExternalStore(
    customerPriceStore.subscribe,
    customerPriceStore.getSnapshot,
    customerPriceStore.getServerSnapshot,
  );
  // Stands for the sizes while the card doesn't know them.
  const [unknownSizes] = useState(() => Symbol('sizes'));
  // By value, so a caller that builds the list inline does not re-run this.
  const sizes = variationIds && JSON.stringify(variationIds);
  const keys = useMemo<readonly PriceKey[]>(
    () => (sizes === undefined ? [unknownSizes] : JSON.parse(sizes)),
    [sizes, unknownSizes],
  );

  const held = keys.map((key) => prices.get(key));
  const isRead = held.every((price) => typeof price === 'object');
  const read = priceReadOf(session, isRead ? (held as BasePrice[]) : null, held.includes('failed'));
  const shown = storefrontApi && read && cardPrice(variationIds ?? [], read);

  useEffect(() => customerPriceStore.addCard(keys), [keys]);

  const isKnown = session.customPrices === 'on';
  const baseUrl = storefrontApi?.baseUrl;
  const publishableKey = storefrontApi?.publishableKey;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `keys` are the sizes to gather.
  useEffect(() => {
    if (!isKnown || baseUrl === undefined || publishableKey === undefined) return;
    customerPriceStore.gather({ baseUrl, publishableKey });
  }, [isKnown, baseUrl, publishableKey, keys]);

  // One time limit from the first moment to the price: the session read, the
  // card's product, the gathering and the request together.
  const latestKeys = useRef(keys);
  useEffect(() => {
    latestKeys.current = keys;
  }, [keys]);
  const isWaiting = shown?.kind === 'loading' && session.customPrices !== 'away';
  useEffect(() => {
    if (!isWaiting) return;
    const deadline = setTimeout(
      () => customerPriceStore.giveUp(latestKeys.current),
      CUSTOMER_SESSION_DEADLINE_MS,
    );
    return () => clearTimeout(deadline);
  }, [isWaiting]);

  return {
    shown: shown || undefined,
    somePricesFailed: Boolean(storefrontApi) && (isKnown ? someFailed : read === 'failed'),
    retry: customerPriceStore.retry,
    priceAdd(input) {
      if (!shown || input.kind === 'gift-card' || input.kind === 'configured-bundle') return input;
      const price = isKnown ? prices.get(input.purchaseOptionId ?? input.variantId ?? '') : null;
      const size = typeof price === 'object' && price && shownPrice(price.variationId, [price]);
      const unitPrice = size && 'cents' in size ? size.cents : undefined;
      return { ...input, display: { ...input.display, unitPrice } };
    },
  };
}
