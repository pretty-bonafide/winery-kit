// The page's one read of a signed-in customer's prices for its list cards
// (`POST /pricing/base`: before promotions, up to 500 sizes). Cards name their
// sizes as they arrive; those named within a short moment go out together, and
// no size is asked about twice while the page stays. Try again asks for every
// size that failed, together. Held in memory only, and dropped when the page
// goes away: somebody else may have been signed in when it was answered. Once
// the customer is known again, the cards on the page ask again.
//
// Internal: cards use it through `useCustomerPrice`.
import { answerForCustomer } from './answer-for-customer.js';
import type { StorefrontApiConfig } from './config.js';
import { type BasePrice, createCustomerContextClient } from './customer-context.js';
import { customerSessionStore } from './customer-session-store.js';
import { onPageSignedOut } from './page-sign-out.js';

/** How long the first size named waits for others. */
export const PRICE_GATHER_MS = 50;
const MAX_SIZES_PER_REQUEST = 500;

/** A size, or a card that doesn't know its sizes yet. */
export type PriceKey = string | symbol;

export interface CustomerPriceState {
  /** A key that isn't here is still loading. */
  prices: ReadonlyMap<PriceKey, BasePrice | 'failed'>;
  /** A card on the page has a price that didn't load. */
  someFailed: boolean;
}

const initialState: CustomerPriceState = { prices: new Map(), someFailed: false };
let state = initialState;
let config: StorefrontApiConfig | null = null;
let gathering: ReturnType<typeof setTimeout> | undefined;
/** Named, not asked yet. */
const queue = new Set<string>();
/** Asked: the request whose answer counts for the size. */
const asked = new Map<string, object>();
const cards = new Set<readonly PriceKey[]>();
const listeners = new Set<() => void>();

function publish(prices: CustomerPriceState['prices']) {
  const someFailed = [...cards].some((keys) => keys.some((key) => prices.get(key) === 'failed'));
  if (prices === state.prices && someFailed === state.someFailed) return;
  state = { prices, someFailed };
  for (const listener of listeners) listener();
}

function send() {
  gathering = undefined;
  // Being asked who it is: the sizes wait until the customer is known again.
  if (!config || customerSessionStore.getSnapshot().customPrices !== 'on') return;
  const sizes = [...queue];
  queue.clear();
  for (let from = 0; from < sizes.length; from += MAX_SIZES_PER_REQUEST) {
    void ask(config, sizes.slice(from, from + MAX_SIZES_PER_REQUEST));
  }
}

async function ask(storefrontApi: StorefrontApiConfig, sizes: string[]) {
  const request = {};
  for (const size of sizes) asked.set(size, request);
  const read = await createCustomerContextClient(storefrontApi).fetchBasePrices(sizes);
  // Given up on, asked again, away or signed out meanwhile: this answer is not used.
  const open = sizes.filter((size) => asked.get(size) === request);
  if (open.length === 0) return;
  const answer = answerForCustomer(read);
  if (!answer) console.error('useCustomerPrice: the prices could not be read.');
  const byId = new Map(answer?.prices.map((row) => [row.variationId, row]));
  const prices = new Map(state.prices);
  for (const size of open) {
    asked.delete(size);
    prices.set(size, byId.get(size) ?? 'failed');
  }
  publish(prices);
}

function forget() {
  clearTimeout(gathering);
  gathering = undefined;
  queue.clear();
  asked.clear();
  publish(new Map());
}

onPageSignedOut(forget);
customerSessionStore.subscribe(() => {
  if (customerSessionStore.getSnapshot().customPrices !== 'away') return;
  forget();
  for (const key of [...cards].flat()) if (typeof key === 'string') queue.add(key);
});

export const customerPriceStore = {
  /** A card is on the page, with these sizes. Returns what takes it away. */
  addCard(keys: readonly PriceKey[]) {
    cards.add(keys);
    for (const key of keys) {
      if (typeof key === 'string' && !state.prices.has(key) && !asked.has(key)) queue.add(key);
    }
    publish(state.prices);
    return () => {
      cards.delete(keys);
      publish(state.prices);
    };
  },

  /** The customer is known: ask for the sizes named so far, and for those that
   * follow within the moment. */
  gather(storefrontApi: StorefrontApiConfig) {
    config = storefrontApi;
    if (queue.size > 0) gathering ??= setTimeout(send, PRICE_GATHER_MS);
  },

  /** A card's time is up: what it still waits for didn't load, and a late
   * answer is not used. */
  giveUp(keys: readonly PriceKey[]) {
    const late = keys.filter((key) => !state.prices.has(key));
    if (late.length === 0) return;
    const prices = new Map(state.prices);
    for (const key of late) {
      prices.set(key, 'failed');
      if (typeof key !== 'string') continue;
      queue.delete(key);
      asked.delete(key);
    }
    publish(prices);
  },

  /** Try again, for every card whose price didn't load. */
  retry() {
    customerSessionStore.retryRead();
    const prices = new Map(state.prices);
    for (const key of [...cards].flat()) {
      if (prices.get(key) !== 'failed') continue;
      prices.delete(key);
      if (typeof key === 'string') queue.add(key);
    }
    publish(prices);
    if (config) customerPriceStore.gather(config);
  },

  getSnapshot: () => state,
  getServerSnapshot: () => initialState,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Tests only: a fresh page. */
  reset: forget,
};
