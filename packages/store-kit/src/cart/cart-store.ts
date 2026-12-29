import { hasPageSignedOut, onPageSignedOut } from '../storefront-api/page-sign-out.js';
import { appendUtmToUrl } from '../utm/core.js';
import { readStoredAcquisition } from '../utm/storage.js';
import {
  noteCartAdapterInUse,
  refuseCartAfterSignOut,
  signedOutCartAction,
  signedOutCartError,
} from './cart-token-sign-out.js';
import type {
  CartAdapter,
  CartAddInput,
  CartAddResult,
  CartErrorPayload,
  CartLine,
  CartLineComponent,
  CartLineEvent,
  CartPriceStatus,
  CartQuote,
  CartSnapshot,
  SavedCart,
} from './cart-types.js';
import { CartRequestError, CartUnreadError, toCartErrorPayload } from './cart-types.js';
import { checkoutInputOf } from './checkout-input.js';
import {
  applyAddItem,
  applyRemoveItem,
  applyUpdateItem,
  isOptimisticLineId,
  optimisticAddLineId,
  sameCartLine,
  sameCartLineForAdd,
  takeServerCart,
  takeServerPrices,
} from './optimistic.js';
import { decidePromotionQuote, withoutQuotedSavings } from './promotion-quote.js';
import { restCartAdapter } from './rest-cart-client.js';

export interface CartStoreState {
  cart: CartSnapshot | null;
  error: CartErrorPayload | null;
  /** True after the host runtime selects the real adapter for this page. */
  isConfigured: boolean;
  isLoading: boolean;
  /** True only while checkout is flushing local changes and creating the
   * checkout session. Background cart persistence is intentionally invisible so
   * line controls and PDP CTAs stay responsive. */
  isMutating: boolean;
  isSidebarOpen: boolean;
  /** Per-visible-line persistence failure. Missing means the line is usable;
   * it may still be syncing in the background. */
  lineSync: Record<string, CartLineSyncState>;
  /** Last-known itemCount from a prior session (read from localStorage at boot).
   * Display-only: the cart indicator shows it before the live `cart` loads so the
   * badge doesn't pop in from empty on a cold page load. Always null on the
   * server snapshot (see getServerSnapshot) so SSR/hydration stay consistent;
   * the live `cart` supersedes it the moment a real cart is read. */
  persistedItemCount: number | null;
}

export interface CartLineSyncState {
  status: 'failed';
  error?: CartErrorPayload;
}

interface ConfigureCartStoreOptions {
  adapter?: CartAdapter;
  initialCart?: CartSnapshot | null;
}

type CartStoreListener = () => void;

const initialState: CartStoreState = {
  cart: null,
  error: null,
  isConfigured: false,
  isLoading: false,
  isMutating: false,
  isSidebarOpen: false,
  lineSync: {},
  persistedItemCount: null,
};

// Display-only last-known count, persisted across sessions/loads. Keyed once per
// origin (each winery site is its own origin), so no per-site key is needed.
const CART_COUNT_STORAGE_KEY = 'pg_cart_item_count_v1';

function loadPersistedItemCount(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CART_COUNT_STORAGE_KEY);
    if (raw == null) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
  }
}

function persistItemCount(count: number | null) {
  if (typeof window === 'undefined') return;
  try {
    if (count == null) window.localStorage.removeItem(CART_COUNT_STORAGE_KEY);
    else window.localStorage.setItem(CART_COUNT_STORAGE_KEY, String(count));
  } catch {
    // localStorage may be unavailable (private mode / quota). It's display-only.
  }
}

let state = initialState;
// Seed the display-only count on the client so the indicator can render the
// last-known badge immediately on a cold load. initialState stays pristine for
// the server snapshot, so this never affects SSR or the hydration match.
const bootItemCount = loadPersistedItemCount();
if (bootItemCount != null) state = { ...state, persistedItemCount: bootItemCount };
let adapter: CartAdapter = restCartAdapter;
let refreshPromise: Promise<CartSnapshot> | null = null;
/** A read could not take the cart whole (a change was waiting, or it failed):
 * read it again once the changes are written. */
let readWhenWritten = false;
let adapterVersion = 0;

// --- Local-first model -------------------------------------------------------
// The displayed cart updates immediately. Remote writes are serialized per line
// in a small outbox, and checkout is the durability boundary: it waits for the
// outbox and refuses to continue while any visible line failed to persist.
//
// Prices come from the platform alone: the page's own price only fills a new
// line until the cart answers. Each answer to a write reprices every line, and
// opening the sheet reads the cart and its quote again, shown together, so that
// a line and the subtotal under it are never from different moments.
let checkoutWrites = 0;
const serverLineIds = new Map<string, string>();
const optimisticInputs = new Map<string, CartAddInput>();
// --- Gift-card and configured-bundle adds -------------------------------------
// These adds settle when the platform answers, not when the line appears: the
// promise `addItem` returns resolves with the cart once the add is written, or
// rejects with the platform's refusal, and a refused add is rolled back off the
// displayed cart (the line goes, or returns to the quantity it had). A product
// add keeps resolving at once, as it always has.
interface PendingAdd {
  resolve: (cart: CartSnapshot) => void;
  reject: (error: unknown) => void;
  /** The line's quantity before this add: 0 when the add started the line. */
  quantityBefore: number;
}
const pendingAdds = new Map<string, PendingAdd[]>();
let giftCardNonce = 0;
const QUANTITY_WRITE_DEBOUNCE_MS = 500;
// Per-line quantity coalescing: while a line is debounced or in flight, further
// taps only update the desired quantity; the drain loop sends the latest once free.
const pendingQuantity = new Map<string, number>();
const drainingLines = new Map<string, Promise<void>>();
const drainTimers = new Map<string, ReturnType<typeof setTimeout>>();
const failedLineErrors = new Map<string, CartErrorPayload>();
const removedLineSnapshots = new Map<string, CartLine>();

// --- A page that has signed out -----------------------------------------------
// Once this page has signed out (storefront-api/page-sign-out.ts) the store
// is empty (`onPageSignedOut`, at the end of this file), asks the adapter
// nothing and applies nothing an adapter answers: a reconfiguration changes
// nothing, a write or checkout the visitor starts reloads the page (once per
// document) and rejects with `signed_out`, changing nothing, and a write, read
// or quote still in flight is dropped where it lands. A refresh, a quote or any
// background call never reloads.

// --- Lazy promotion quote -----------------------------------------------------
// Order promotions come from a separate quote read that only the open cart
// sheet shows. `cartGeneration` bumps whenever the displayed cart's contents
// change; a quote is tagged with the generation it was started for, so a result
// that lands after the cart moved on is discarded (see promotion-quote.ts).
let cartGeneration = 0;
let quotedGeneration: number | null = null;
let inFlightQuoteGeneration: number | null = null;

const listeners = new Set<CartStoreListener>();

function emit() {
  for (const listener of listeners) listener();
}

function buildLineSync(): Record<string, CartLineSyncState> {
  const visibleLineIds = new Set(state.cart?.lines.map((line) => line.id) ?? []);
  const lineSync: Record<string, CartLineSyncState> = {};

  for (const [lineId, error] of failedLineErrors) {
    if (visibleLineIds.has(lineId)) lineSync[lineId] = { status: 'failed', error };
  }

  return lineSync;
}

function setState(nextState: Partial<CartStoreState>) {
  state = { ...state, ...nextState };
  state = { ...state, lineSync: buildLineSync() };
  // Mirror the live count to localStorage whenever the cart changes, so the next
  // cold load can show it immediately (see persistedItemCount).
  if ('cart' in nextState) {
    const persistedItemCount = state.cart?.itemCount ?? null;
    state = { ...state, persistedItemCount };
    persistItemCount(persistedItemCount);
  }
  emit();
}

function emptySnapshot(): CartSnapshot {
  return {
    id: 'local-cart',
    currency: 'USD',
    itemCount: 0,
    subtotal: 0,
    checkoutUrl: '',
    lines: [],
    promotions: [],
    updatedAt: new Date().toISOString(),
  };
}

function currentCart(): CartSnapshot {
  return state.cart ?? emptySnapshot();
}

function withLines(cart: CartSnapshot, lines: CartLine[]): CartSnapshot {
  const active = lines.filter((line) => line.quantity > 0);
  return {
    ...cart,
    lines: active,
    itemCount: active.reduce((total, line) => total + line.quantity, 0),
    subtotal: active.reduce((total, line) => total + line.quantity * line.unitPrice, 0),
    updatedAt: new Date().toISOString(),
  };
}

/** The platform's line for a displayed one, in one of its answers. */
function serverLineIn(serverCart: CartSnapshot) {
  const byId = new Map(serverCart.lines.map((line) => [line.id, line]));
  return (lineId: string) => byId.get(serverIdFor(lineId) ?? '');
}

/** What an answer to a write changes on the displayed cart: every line's price,
 * and promotions where the adapter sends them along. */
function takeWriteAnswer(serverCart: CartSnapshot) {
  mergeServerPromotions(serverCart);
  setState({ cart: takeServerPrices(currentCart(), serverLineIn(serverCart)) });
}

/** A price still awaited with nothing under way to bring it didn't load. */
function failAwaitedPrices() {
  setPriceStatus('loading', 'failed', (id) => !pendingQuantity.has(id) && !drainingLines.has(id));
}

function setPriceStatus(
  from: CartPriceStatus,
  to: CartPriceStatus,
  applies: (lineId: string) => boolean = () => true,
) {
  const { cart } = state;
  if (!cart?.lines.some((line) => line.priceStatus === from && applies(line.id))) return;
  const lines = cart.lines.map((line) =>
    line.priceStatus === from && applies(line.id) ? { ...line, priceStatus: to } : line,
  );
  setState({ cart: { ...cart, lines } });
}

/** For adapters without `getPromotions`, promotions ride on write responses.
 * A write response is not tied to the displayed contents: responses can land
 * out of order, and a failed write leaves the display ahead of the server. Its
 * promotions keep their names and nudges and carry no amount. */
function mergeServerPromotions(serverCart: CartSnapshot) {
  if (canQuote()) return;
  if (!('promotions' in serverCart)) return;
  setState({
    cart: { ...currentCart(), promotions: withoutQuotedSavings(serverCart.promotions ?? []) },
  });
}

function isOutboxIdle() {
  return pendingQuantity.size === 0 && drainingLines.size === 0 && drainTimers.size === 0;
}

/** The displayed cart's contents changed: any quote so far is out of date. */
function bumpCartGeneration() {
  cartGeneration += 1;
}

/** An edited cart keeps its promotions' names and nudges, not the quote's amounts. */
function editedCart({ quote: _quote, ...cart }: CartSnapshot): CartSnapshot {
  if (!cart.promotions) return cart;
  return { ...cart, promotions: withoutQuotedSavings(cart.promotions) };
}

/** Show one quote's promotions and amounts, or none. */
function setQuote({ promotions, totals }: CartQuote) {
  if (!state.cart) return;
  setState({ cart: { ...state.cart, promotions, quote: totals } });
}

function canQuote() {
  return adapter.getQuote !== undefined || adapter.getPromotions !== undefined;
}

async function readQuote(): Promise<CartQuote> {
  if (adapter.getQuote) return adapter.getQuote();
  return { promotions: (await adapter.getPromotions?.()) ?? [] };
}

/** The quote, or null when it failed. Promotions are an optional nudge, not cart
 * state, so a failure shows none; the next sheet open or edit asks again. */
async function readQuoteOrNull(): Promise<CartQuote | null> {
  inFlightQuoteGeneration = cartGeneration;
  try {
    return await readQuote();
  } catch (error) {
    console.error('[storefront] cart promotion quote failed', error);
    return null;
  }
}

function promotionDecision(quoted: number | null) {
  return decidePromotionQuote({
    canQuote: canQuote(),
    isSidebarOpen: state.isSidebarOpen,
    lineCount: state.cart?.lines.length ?? 0,
    hasPromotions: (state.cart?.promotions?.length ?? 0) > 0,
    outboxIdle: isOutboxIdle(),
    hasFailedWrites: failedLineErrors.size > 0,
    cartGeneration,
    quotedGeneration: quoted,
    inFlightGeneration: inFlightQuoteGeneration,
  });
}

/** Imperative shell around decidePromotionQuote: gathers the facts, then
 * quotes, clears, or does nothing. Safe to call after any state change. */
function syncPromotions() {
  if (!state.isConfigured || hasPageSignedOut()) return;
  const decision = promotionDecision(quotedGeneration);
  if (decision === 'clear') setQuote({ promotions: [] });
  if (decision === 'quote') void quotePromotions();
}

async function quotePromotions() {
  const version = adapterVersion;
  const generation = cartGeneration;
  const quote = await readQuoteOrNull();

  // configure() with a new adapter resets the quote bookkeeping itself.
  if (version !== adapterVersion || hasPageSignedOut()) return;
  inFlightQuoteGeneration = null;
  if (generation !== cartGeneration) {
    // The cart changed while this was in flight: drop the result and quote
    // the newer cart if it is still visible.
    syncPromotions();
    return;
  }
  // A failed quote leaves this generation unquoted. No immediate re-sync, which
  // would retry a failing quote in a loop.
  if (quote) quotedGeneration = generation;
  setQuote(quote ?? { promotions: [] });
}

function restoreRemovedLine(lineId: string) {
  const removedLine = removedLineSnapshots.get(lineId);
  if (!removedLine) return;

  const cart = currentCart();
  if (cart.lines.some((line) => line.id === lineId)) return;
  setState({ cart: withLines(cart, [...cart.lines, removedLine]) });
}

function beginCheckout() {
  checkoutWrites += 1;
  setState({ error: null, isMutating: true });
}

function endCheckout() {
  checkoutWrites = Math.max(0, checkoutWrites - 1);
  setState({ isMutating: checkoutWrites > 0 });
}

function markLineFailed(lineId: string, error: unknown) {
  const payload = toCartErrorPayload(error);
  failedLineErrors.set(lineId, payload);
  setState({ error: payload });
}

/** A refused checkout names the ticket lines it refused: each shows the reason
 * and holds checkout back until it is changed or removed. The refusal is about
 * the quantities checkout was asked for (`asked`), so a line changed since then
 * is left alone. */
function markRefusedTicketLines(error: unknown, asked: readonly CartLine[]) {
  const refusal = error instanceof CartRequestError ? error.refusal : undefined;
  if (!refusal || !('itemIds' in refusal)) return;
  const askedQuantity = new Map(asked.map((line) => [line.id, line.quantity]));
  for (const { id, quantity } of currentCart().lines) {
    const serverId = serverIdFor(id);
    if (serverId === null || !refusal.itemIds.includes(serverId)) continue;
    if (askedQuantity.get(id) === quantity) markLineFailed(id, error);
  }
}

function clearLineState(lineId: string) {
  failedLineErrors.delete(lineId);
  setState({});
}

/** The server id to address for a displayed line, or null when the line was
 * added optimistically and the server has not acknowledged it yet (its write
 * waits for the add to resolve and supply the real id). */
function serverIdFor(localId: string): string | null {
  const mapped = serverLineIds.get(localId);
  if (mapped) return mapped;
  return isOptimisticLineId(localId) ? null : localId;
}

/** Learn the real server id for a just-added line from the add response, so
 * later edits (and checkout) target the right line. An answer that names the id
 * without having the line is still a stored add. The displayed line keeps
 * its local quantity and takes only what the platform names: what a
 * bundle holds, a ticket's event, and a gift card's or configured bundle's
 * title. */
function adoptServerLineId(optId: string, input: CartAddInput, serverCart: CartAddResult) {
  const serverLine = findAddedServerLine(input, serverCart);
  const serverId = serverLine?.id ?? serverCart.addedLineId;
  if (!serverId) return false;
  adoptWrittenLine(optId, serverId);
  // The platform owns what it names once it answers. Its components replace
  // the caption the add guessed from the product read (whose names can differ,
  // e.g. a wine named by its unit); a server line without components keeps the
  // displayed caption. A gift card's or a configured bundle's title is the
  // platform's too (the add titled it from the product read); a product line
  // keeps its CMS title, as it always has. Only an answer for the current
  // adapter gets here (the drain drops one that lands after a
  // `configure({ adapter })` or a sign-out), and it changes only the line this
  // add wrote, while that line is still shown.
  const { cart } = state;
  const shown = cart?.lines.find((line) => line.id === optId);
  if (cart && shown && serverLine) {
    const { components, event } = serverLine;
    const takesEvent = event !== undefined && !sameEvent(shown.event, event);
    const takesTitle =
      (input.kind === 'gift-card' || input.kind === 'configured-bundle') &&
      serverLine.title.trim() !== '' &&
      serverLine.title !== shown.title;
    const takesComponents =
      components !== undefined && !sameComponents(shown.components, components);
    if (takesTitle || takesComponents || takesEvent) {
      setState({
        cart: {
          ...cart,
          lines: cart.lines.map((line) =>
            line.id === optId
              ? {
                  ...line,
                  ...(takesTitle ? { title: serverLine.title } : {}),
                  ...(takesComponents ? { components } : {}),
                  ...(takesEvent ? { event } : {}),
                }
              : line,
          ),
        },
      });
    }
  }
  return true;
}

/** The add is stored: from here its line is addressed, never added again. */
function adoptWrittenLine(optId: string, serverId: string) {
  serverLineIds.set(optId, serverId);
  optimisticInputs.delete(optId);
}

function sameEvent(a: CartLineEvent | undefined, b: CartLineEvent): boolean {
  return (
    a !== undefined &&
    a.id === b.id &&
    a.startsAt === b.startsAt &&
    a.timezone === b.timezone &&
    a.ticketClassName === b.ticketClassName
  );
}

function sameComponents(
  a: readonly CartLineComponent[] | undefined,
  b: readonly CartLineComponent[],
): boolean {
  return (
    a !== undefined &&
    a.length === b.length &&
    a.every(
      (entry, index) => entry.title === b[index]?.title && entry.quantity === b[index]?.quantity,
    )
  );
}

/** The server line an add wrote: the one whose id the add answered. Without an
 * id, a product finds its variation's line and a configured bundle its choice's;
 * a gift card (one line per card) can't be told apart. */
function findAddedServerLine(input: CartAddInput, serverCart: CartAddResult) {
  const { addedLineId } = serverCart;
  if (addedLineId) return serverCart.lines.find((line) => line.id === addedLineId);
  if (input.kind === 'gift-card') return undefined;
  if (input.kind === 'configured-bundle')
    return serverCart.lines.find((line) => sameCartLineForAdd(line, input));
  return serverCart.lines.find((line) => sameCartLine(line, input));
}

function settlesOnAnswer(input: CartAddInput) {
  return input.kind === 'gift-card' || input.kind === 'configured-bundle';
}

/** The add input with the quantity the outbox wants written. A gift card is
 * always one card. */
function withQuantity(input: CartAddInput, quantity: number): CartAddInput {
  return input.kind === 'gift-card' ? input : { ...input, quantity };
}

function resolvePendingAdds(localId: string) {
  const waiting = pendingAdds.get(localId);
  if (!waiting) return;
  pendingAdds.delete(localId);
  for (const add of waiting) add.resolve(currentCart());
}

function rejectPendingAdds(localId: string, error: unknown) {
  const waiting = pendingAdds.get(localId);
  if (!waiting) return;
  pendingAdds.delete(localId);
  for (const add of waiting) add.reject(error);
}

/** A refused gift-card or configured-bundle add: take it back off the
 * displayed cart (the line goes, or returns to its quantity before the add),
 * show the platform's message, and reject the add. False when no such add is
 * waiting on this line, so the caller marks the line failed as before. */
function rollBackRefusedAdd(localId: string, error: unknown) {
  const waiting = pendingAdds.get(localId);
  if (!waiting || waiting.length === 0) return false;
  const quantityBefore = waiting[0]?.quantityBefore ?? 0;
  const cart = currentCart();
  bumpCartGeneration();
  if (quantityBefore <= 0) {
    optimisticInputs.delete(localId);
    serverLineIds.delete(localId);
    failedLineErrors.delete(localId);
    setState({
      cart: editedCart(applyRemoveItem(cart, localId)),
      error: toCartErrorPayload(error),
    });
  } else {
    failedLineErrors.delete(localId);
    setState({
      cart: editedCart(applyUpdateItem(cart, localId, quantityBefore)),
      error: toCartErrorPayload(error),
    });
  }
  rejectPendingAdds(localId, error);
  return true;
}

function quantityFixedError() {
  return new CartRequestError({
    code: 'quantity_fixed',
    message: "This item's quantity can't be changed. Remove it instead.",
    recoverable: false,
    refusal: { reason: 'quantity_fixed' },
  });
}

function missingServerLineError() {
  return new CartRequestError({
    code: 'cart_request_failed',
    message: 'Cart line was saved, but the server response could not be matched.',
  });
}

function blockedCheckoutError() {
  return new CartRequestError({
    code: 'cart_request_failed',
    message: 'Some cart changes could not be saved. Adjust the highlighted items and try again.',
  });
}

function cartNotReadyError() {
  return new CartRequestError({
    code: 'cart_unavailable',
    message: 'Cart is not ready yet.',
  });
}

function drainLine(localId: string) {
  const existing = drainingLines.get(localId);
  if (existing) return existing;

  const version = adapterVersion;
  const promise: Promise<void> = drainLineQueue(localId, version).finally(() => {
    if (drainingLines.get(localId) === promise) drainingLines.delete(localId);
    // Reconfigured meanwhile (`configure({ adapter })`): this drain belongs to
    // the old adapter, whose adds were already rejected; it settles nothing.
    if (version !== adapterVersion) return;
    if (hasPageSignedOut()) {
      rejectPendingAdds(localId, signedOutCartError());
      return;
    }
    // An add waiting on this line settles once nothing more is queued for it.
    if (!pendingQuantity.has(localId) && !drainTimers.has(localId)) {
      const failed = failedLineErrors.get(localId);
      if (failed) rejectPendingAdds(localId, new CartRequestError(failed));
      else resolvePendingAdds(localId);
    }
    if (!pendingQuantity.has(localId) && !failedLineErrors.has(localId)) {
      clearLineState(localId);
    }
    // The last write settling is when a quote can match the displayed cart.
    if (readWhenWritten && isOutboxIdle()) readCartAgain();
    else {
      failAwaitedPrices();
      syncPromotions();
    }
  });
  drainingLines.set(localId, promise);
  return promise;
}

function scheduleDrainLine(localId: string) {
  const existing = drainTimers.get(localId);
  if (existing) globalThis.clearTimeout(existing);

  const timeout = globalThis.setTimeout(() => {
    drainTimers.delete(localId);
    void drainLine(localId);
  }, QUANTITY_WRITE_DEBOUNCE_MS);
  drainTimers.set(localId, timeout);
}

function flushScheduledDrains() {
  for (const [lineId, timeout] of drainTimers) {
    globalThis.clearTimeout(timeout);
    drainTimers.delete(lineId);
    void drainLine(lineId);
  }
}

async function drainLineQueue(localId: string, version: number) {
  // A page that has signed out, or a store reconfigured with a new adapter,
  // sends no further write for this drain and applies no answer in flight
  // (each `await` below is followed by this check).
  const isStale = () => hasPageSignedOut() || version !== adapterVersion;
  try {
    while (pendingQuantity.has(localId) && !isStale()) {
      const target = pendingQuantity.get(localId) as number;
      pendingQuantity.delete(localId);

      const serverId = serverIdFor(localId);
      if (serverId === null) {
        if (target <= 0) {
          clearLineState(localId);
          optimisticInputs.delete(localId);
          removedLineSnapshots.delete(localId);
          continue;
        }

        const input = optimisticInputs.get(localId);
        if (!input) {
          markLineFailed(localId, missingServerLineError());
          break;
        }

        try {
          const serverCart = await adapter.addItem(withQuantity(input, target));
          if (isStale()) return;
          if (!adoptServerLineId(localId, input, serverCart)) throw missingServerLineError();
          takeWriteAnswer(serverCart);
          // Saved, so an earlier refusal of this line no longer stands.
          clearLineState(localId);
        } catch (error) {
          if (isStale()) return;
          // Stored, and only not read: the line stays, and is not sent again.
          if (error instanceof CartUnreadError && error.lineId) {
            adoptWrittenLine(localId, error.lineId);
            clearLineState(localId);
            continue;
          }
          if (pendingQuantity.has(localId)) continue;
          if (rollBackRefusedAdd(localId, error)) break;
          markLineFailed(localId, error);
          break;
        }

        continue;
      }

      try {
        const serverCart = await (target <= 0
          ? adapter.removeItem(serverId)
          : adapter.updateItem(serverId, target)
        ).catch((error: unknown) => {
          // Stored, and only not read: there is no answer to take prices from.
          if (error instanceof CartUnreadError) return null;
          throw error;
        });
        if (isStale()) return;
        if (serverCart) takeWriteAnswer(serverCart);
        clearLineState(localId);
        if (target <= 0) {
          serverLineIds.delete(localId);
          optimisticInputs.delete(localId);
          removedLineSnapshots.delete(localId);
        }
      } catch (error) {
        if (isStale()) return;
        if (pendingQuantity.has(localId)) continue;
        if (target <= 0) restoreRemovedLine(localId);
        else if (rollBackRefusedAdd(localId, error)) break;
        markLineFailed(localId, error);
        break;
      }
    }
  } catch (error) {
    if (!isStale()) markLineFailed(localId, error);
  }
}

async function waitForWritableCart() {
  flushScheduledDrains();

  while (drainingLines.size > 0 || drainTimers.size > 0) {
    flushScheduledDrains();
    await Promise.allSettled([...drainingLines.values()]);
  }

  if (failedLineErrors.size > 0) {
    throw blockedCheckoutError();
  }
}

/** Forgets everything held beside the displayed cart: queued and failed writes,
 * the lines and inputs kept for them, a checkout under way and the quote. An
 * add still waiting for its answer rejects with `error`. */
function forgetPendingWork(error: CartRequestError) {
  refreshPromise = null;
  readWhenWritten = false;
  checkoutWrites = 0;
  serverLineIds.clear();
  optimisticInputs.clear();
  pendingQuantity.clear();
  for (const timeout of drainTimers.values()) globalThis.clearTimeout(timeout);
  drainTimers.clear();
  drainingLines.clear();
  failedLineErrors.clear();
  removedLineSnapshots.clear();
  for (const lineId of [...pendingAdds.keys()]) rejectPendingAdds(lineId, error);
  quotedGeneration = null;
  inFlightQuoteGeneration = null;
  bumpCartGeneration();
}

/** A read whose failure the state already says. */
function readCartAgain() {
  cartStore.refresh().catch(() => {});
}

async function readCart(version: number): Promise<CartSnapshot> {
  const generation = cartGeneration;
  const isFirst = state.cart === null;
  const isStale = () => hasPageSignedOut() || version !== adapterVersion;
  readWhenWritten = false;
  if (isFirst) setState({ error: null, isLoading: true });

  // The quote is asked beside the cart and shown with it. A line that has no
  // price yet doesn't wait for it: the quote then follows (`syncPromotions`).
  const isPriceMissing = currentCart().lines.some((line) => line.priceStatus);
  const quoteRead =
    !isPriceMissing && promotionDecision(null) === 'quote' ? readQuoteOrNull() : undefined;

  let serverCart: CartSnapshot;
  let quote: CartQuote | null | undefined;
  try {
    [serverCart, quote] = await Promise.all([adapter.getCart(), quoteRead]);
  } catch (error) {
    if (isStale()) return currentCart();
    if (quoteRead) inFlightQuoteGeneration = null;
    failAwaitedPrices();
    if (!isFirst) {
      console.error('[storefront] cart read failed', error);
      return currentCart();
    }
    readWhenWritten = true;
    setState({ error: toCartErrorPayload(error), isLoading: false });
    throw error;
  }

  if (isStale()) return currentCart();
  if (quoteRead) inFlightQuoteGeneration = null;
  if (generation !== cartGeneration || !isOutboxIdle() || failedLineErrors.size > 0) {
    // The shopper's change wins: take the prices, and the rest once it is written.
    readWhenWritten = true;
    setState({
      cart: takeServerPrices(currentCart(), serverLineIn(serverCart)),
      isLoading: false,
    });
    failAwaitedPrices();
    if (isOutboxIdle() && failedLineErrors.size === 0) {
      refreshPromise = null;
      readCartAgain();
    } else syncPromotions();
    return currentCart();
  }

  bumpCartGeneration();
  const before = currentCart();
  const cart = takeServerCart(editedCart(before), serverCart, serverLineIn(serverCart));
  // The same wine added again is a new line, so its old id is forgotten.
  for (const { id } of before.lines)
    if (!cart.lines.some((line) => line.id === id)) serverLineIds.delete(id);
  if (quoteRead) {
    if (quote) quotedGeneration = cartGeneration;
    setState({
      cart: { ...cart, promotions: quote?.promotions ?? [], quote: quote?.totals },
      isLoading: false,
    });
  } else {
    setState({ cart, isLoading: false });
    syncPromotions();
  }
  return currentCart();
}

export const cartStore = {
  configure(options: ConfigureCartStoreOptions) {
    // A page that has signed out keeps what it shows: a `CartRuntime` remount
    // or a config change after the sign-out changes nothing (no new adapter,
    // no reset of promotions, loading or mutation state, no `initialCart`).
    if (hasPageSignedOut()) return;
    if (options.adapter) {
      adapter = options.adapter;
      noteCartAdapterInUse(adapter);
      adapterVersion += 1;
      forgetPendingWork(cartNotReadyError());
      setState({
        // The quote belongs to the previous adapter's server cart.
        cart: state.cart ? { ...state.cart, promotions: [], quote: undefined } : null,
        error: null,
        isConfigured: true,
        isLoading: false,
        isMutating: false,
      });
    }
    if ('initialCart' in options) {
      bumpCartGeneration();
      setState({ cart: options.initialCart ?? null });
    }
    syncPromotions();
  },

  getSnapshot() {
    return state;
  },

  /** Stable, pristine snapshot for SSR and the hydration render. It never carries
   * the localStorage-seeded `persistedItemCount`, so the server-rendered markup
   * matches the first client render; useSyncExternalStore then swaps to the live
   * getSnapshot (which has the seeded count) right after hydration. */
  getServerSnapshot() {
    return initialState;
  },

  subscribe(listener: CartStoreListener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /** Reads the cart from the server and shows it, with its quote when the sheet
   * is open. What the shopper changed meanwhile wins: such a read brings prices
   * only, and the cart is read again once the change is written. Rejects only
   * when there was no cart to show yet; a later read that fails changes nothing. */
  async refresh() {
    if (!state.isConfigured) return currentCart();
    if (hasPageSignedOut()) return currentCart();
    if (refreshPromise) return refreshPromise;
    // A write under way answers with the cart; this read comes after it.
    if (!isOutboxIdle()) {
      readWhenWritten = true;
      return currentCart();
    }

    const read = readCart(adapterVersion).finally(() => {
      if (refreshPromise === read) refreshPromise = null;
    });
    refreshPromise = read;
    return read;
  },

  /** Try again, after a cart or a line's price didn't load. */
  retryRead() {
    setPriceStatus('failed', 'loading');
    readCartAgain();
  },

  /** Adds to the cart at once and writes it in the background. A product add
   * resolves immediately. A gift-card or configured-bundle add resolves when
   * the platform has written it, and rejects with its refusal (a
   * `CartRequestError` whose `refusal` says why, and whose message is the
   * platform's), after taking the add back off the displayed cart. */
  addItem(input: CartAddInput): Promise<CartSnapshot> {
    if (hasPageSignedOut()) return Promise.reject(signedOutCartAction());
    if (!state.isConfigured) return Promise.reject(cartNotReadyError());
    bumpCartGeneration();
    const before = currentCart();
    const existing = before.lines.find((cartLine) => sameCartLineForAdd(cartLine, input));
    giftCardNonce += 1;
    const localId = existing?.id ?? optimisticAddLineId(input, String(giftCardNonce));
    setState({
      cart: editedCart(applyAddItem(before, input, { lineId: localId })),
      error: null,
      isSidebarOpen: true,
    });

    const line = currentCart().lines.find((cartLine) => cartLine.id === localId);
    const quantity = input.kind === 'gift-card' ? 1 : (input.quantity ?? 1);
    if (isOptimisticLineId(localId)) {
      optimisticInputs.set(localId, withQuantity(input, quantity));
    }
    pendingQuantity.set(localId, line?.quantity ?? quantity);
    scheduleDrainLine(localId);
    if (!settlesOnAnswer(input)) return Promise.resolve(state.cart as CartSnapshot);
    return new Promise<CartSnapshot>((resolve, reject) => {
      const waiting = pendingAdds.get(localId) ?? [];
      waiting.push({ resolve, reject, quantityBefore: existing?.quantity ?? 0 });
      pendingAdds.set(localId, waiting);
    });
  },

  /** 0 removes the line, as `removeItem` does: it comes back if that fails. A
   * line whose quantity is fixed (a gift card) only goes: any other quantity is
   * refused with `quantity_fixed`, changing nothing. */
  updateItem(lineId: string, quantity: number) {
    if (hasPageSignedOut()) return Promise.reject(signedOutCartAction());
    if (!state.isConfigured) return Promise.reject(cartNotReadyError());
    if (quantity <= 0) return cartStore.removeItem(lineId);
    const fixed = currentCart().lines.find((line) => line.id === lineId)?.quantityFixed === true;
    if (fixed) return Promise.reject(quantityFixedError());
    failedLineErrors.delete(lineId);
    bumpCartGeneration();
    setState({ cart: editedCart(applyUpdateItem(currentCart(), lineId, quantity)), error: null });
    pendingQuantity.set(lineId, quantity);
    scheduleDrainLine(lineId);
    syncPromotions();
    return Promise.resolve(state.cart as CartSnapshot);
  },

  removeItem(lineId: string) {
    if (hasPageSignedOut()) return Promise.reject(signedOutCartAction());
    if (!state.isConfigured) return Promise.reject(cartNotReadyError());
    const line = currentCart().lines.find((cartLine) => cartLine.id === lineId);
    if (line) removedLineSnapshots.set(lineId, line);
    failedLineErrors.delete(lineId);
    bumpCartGeneration();
    setState({ cart: editedCart(applyRemoveItem(currentCart(), lineId)), error: null });
    // Queue a server delete; for a not-yet-acknowledged line it fires once the
    // add resolves and supplies the real id.
    pendingQuantity.set(lineId, 0);
    scheduleDrainLine(lineId);
    // An emptied cart drops its promotions now rather than after the write.
    syncPromotions();
    return Promise.resolve(state.cart as CartSnapshot);
  },

  async checkout() {
    if (hasPageSignedOut()) throw signedOutCartAction();
    if (!state.isConfigured) throw cartNotReadyError();
    beginCheckout();
    let asked: readonly CartLine[] = [];
    try {
      await waitForWritableCart();
      refuseCartAfterSignOut();
      asked = currentCart().lines;
      const acquisition = readStoredAcquisition();
      const { url } = await adapter.createCheckout(checkoutInputOf(acquisition));
      // A checkout answered after this page signed out is not gone to.
      refuseCartAfterSignOut();
      window.location.href = appendUtmToUrl(url, acquisition.utm);
    } catch (error) {
      if (hasPageSignedOut()) throw error;
      markRefusedTicketLines(error, asked);
      setState({ error: toCartErrorPayload(error) });
      endCheckout();
      throw error;
    }
  },

  /** Opening the sheet reads the cart and its quote again. While it stays open
   * it keeps what it shows, until the shopper changes the cart. */
  openSidebar() {
    setState({ isSidebarOpen: true });
    readCartAgain();
  },

  closeSidebar() {
    setState({ isSidebarOpen: false });
  },

  /** What waits in the signed-in customer's own cart on the store. The store
   * keeps none of it: the open drawer asks and holds the answer. */
  async readSavedCart(): Promise<SavedCart | null> {
    return (await adapter.getSavedCart?.()) ?? null;
  },
};

// A page that has signed out holds nothing of that customer's cart. (A cart the
// sign-out left with the visitor is read again after the reload.)
onPageSignedOut(() => {
  forgetPendingWork(signedOutCartError());
  setState({ cart: emptySnapshot(), error: null, isLoading: false, isMutating: false });
});

// Standard cross-site event names (all kit-based sites share them); inline
// scripts and Astro components can poke the store without importing it.
if (typeof window !== 'undefined') {
  window.addEventListener('pg:cart-refresh', () => {
    void cartStore.refresh();
  });

  window.addEventListener('pg:cart-open', () => {
    cartStore.openSidebar();
  });
}
