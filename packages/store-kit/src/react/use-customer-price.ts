import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CartAddInput } from '../cart/cart-types.js';
import { type CardPrice, cardPrice, shownPrice } from '../pdp/shown-price.js';
import type { StorefrontApiConfig } from '../storefront-api/config.js';
import type { BasePrice } from '../storefront-api/customer-context.js';
import { customerPriceStore, type PriceKey } from '../storefront-api/customer-price-store.js';
import { CUSTOMER_SESSION_DEADLINE_MS } from '../storefront-api/customer-session-store.js';
import { priceReadOf, showsCustomerPrices, usePriceSession } from './price-read.js';

export interface UseCustomerPriceOptions {
  /** The same value the cart uses. Without it, or on a page without
   * `showCustomerPrices`, the card shows the site's own price. */
  storefrontApi?: StorefrontApiConfig;
  /** The ids of every size the card stands for. `undefined` while the card
   * doesn't know them (its product is still being read, or that read failed):
   * the price then waits, and says that it didn't load after the time limit.
   * An empty list is the same. */
  variationIds: readonly string[] | undefined;
}

export interface CustomerPriceResult {
  /** What the card shows. `undefined`: the site's own price, as for every
   * visitor and for a winery without custom prices. */
  shown: CardPrice | undefined;
  /** Try again: asks for every price on the page that didn't load. */
  retry: () => void;
  /** The add with this customer's price for its size, so that the drawer opens
   * with it, or with none while the card shows none. `usePurchaseAction` does
   * this for a card that passes it `customerPrice`. */
  priceAdd: <Input extends CartAddInput>(input: Input) => Input;
}

/**
 * The price on a list card, on a site with `showCustomerPrices`: the customer's
 * own where the winery has custom prices, by the wine page's rules. Until the
 * page's one session read has answered no card shows an amount; then a visitor
 * sees the site's own price and nothing is asked. `CustomerPrice` (store-ui) draws the result.
 */
export function useCustomerPrice(options: UseCustomerPriceOptions): CustomerPriceResult {
  const { storefrontApi, variationIds } = options;
  const session = usePriceSession(storefrontApi);
  const { prices } = useSyncExternalStore(
    customerPriceStore.subscribe,
    customerPriceStore.getSnapshot,
    customerPriceStore.getServerSnapshot,
  );
  // Stands for the sizes while the card doesn't know them.
  const [unknownSizes] = useState(() => Symbol('sizes'));
  // By value, so a caller that builds the list inline does not re-run this.
  const sizes = variationIds?.length ? JSON.stringify(variationIds) : undefined;
  const keys = useMemo<readonly PriceKey[]>(
    () => (sizes === undefined ? [unknownSizes] : JSON.parse(sizes)),
    [sizes, unknownSizes],
  );

  const held = keys.map((key) => prices.get(key));
  const isRead = held.every((price) => typeof price === 'object');
  const read = priceReadOf(
    storefrontApi,
    session,
    isRead ? (held as BasePrice[]) : null,
    held.includes('failed'),
  );
  const shown = storefrontApi && read && cardPrice(variationIds ?? [], read);

  const isFollowing = storefrontApi !== undefined && showsCustomerPrices(storefrontApi, session);
  useEffect(
    () => (isFollowing ? customerPriceStore.addCard(keys) : undefined),
    [isFollowing, keys],
  );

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
    shown,
    retry: customerPriceStore.retry,
    priceAdd(input) {
      if (!shown || input.kind === 'gift-card' || input.kind === 'configured-bundle') return input;
      const price =
        'cents' in shown ? prices.get(input.purchaseOptionId ?? input.variantId ?? '') : null;
      const size = typeof price === 'object' && price && shownPrice(price.variationId, [price]);
      const unitPrice = size && 'cents' in size ? size.cents : undefined;
      return { ...input, display: { ...input.display, unitPrice } };
    },
  };
}

export interface FailedPricesResult {
  /** A card on this page has a price that didn't load. */
  somePricesFailed: boolean;
  /** Try again: asks for every price on the page that didn't load. A product
   * that didn't load is the site's to read again. */
  retry: () => void;
}

/** For one message above a list, in place of one on each card. */
export function useFailedPrices(storefrontApi?: StorefrontApiConfig): FailedPricesResult {
  const session = usePriceSession(storefrontApi);
  const someFailed = useSyncExternalStore(
    customerPriceStore.subscribe,
    () => customerPriceStore.getSnapshot().someFailed,
    () => false,
  );
  return {
    somePricesFailed: priceReadOf(storefrontApi, session, null, someFailed) === 'failed',
    retry: customerPriceStore.retry,
  };
}
