import { customerSessionStore } from '../storefront-api/customer-session-store.js';
import { customerWait } from '../storefront-api/customer-wait.js';
import { hasPageSignedOut, onPageSignedOut } from '../storefront-api/page-sign-out.js';
import { appendUtmToUrl } from '../utm/core.js';
import { readStoredAcquisition } from '../utm/storage.js';
import {
  cartTokenInUse,
  noteCartAdapterInUse,
  noteCartLock,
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
  CartPriceStatus,
  CartQuote,
  CartSnapshot,
  SavedCart,
} from './cart-types.js';
import {
  CartRequestError,
  CartUnreadError,
  CHANGE_NOT_SAVED,
  toCartErrorPayload,
} from './cart-types.js';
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
  totalsOf,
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
  /** True from the press on Sign out until the store's answer: the cart takes no
   * add, change, removal or checkout, so turn the controls for them off. */
  isSigningOut: boolean;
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
  /** The change failed, and the line shows what the platform has again: it no
   * longer holds checkout back. */
  canCheckout?: true;
  /** The add failed: the line isn't in the platform's cart, so it counts in
   * neither the cart's subtotal nor its number of items. */
  notAdded?: true;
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
  isSigningOut: false,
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
let adapterVersion = 0;

// --- Local-first model -------------------------------------------------------
// The displayed cart updates immediately. Remote writes are serialized per line
// in a small outbox, and checkout is the durability boundary: it waits for the
// outbox and refuses to continue while any visible line failed to persist.
//
// The platform's cart is taken over in one place, `readCart`: whole (lines,
// quantities and prices, with the quote), whenever no change is waiting or under
// way. A change overtakes a read under way, which is then dropped whole; one new
// read follows once the changes are through, written or failed. A failed change
// then shows what the platform has, and a failed add stays beside its cart. The
// answer to an add tells only of the line it wrote.
let checkoutWrites = 0;
// Those of them that have gone to the store: they end if this page comes back.
let checkoutsGone = 0;
let signOutsPressed = 0;
let signOutsAnswered = 0;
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
/** Lines with a failed change. Each holds checkout back: a failed write until the
 * platform's cart is shown again (a failed add is not in it), a line checkout
 * refused until it is changed. */
interface LineFailure {
  error: CartErrorPayload;
  holdsCheckout: 'until-read' | 'until-changed' | false;
}
const failedLines = new Map<string, LineFailure>();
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
/** The generation of the platform's cart taken over last. */
let readGeneration = 0;

// --- A page that is left and comes back ----------------------------------------
// Where a customer may have prices of their own, the cart's amounts are dropped
// when the page goes away (`customerWait`), and nothing read before supplies
// them again. The items, the quantities and the writes stay. Once the customer
// is known again the cart is read once: after the writes, when some wait.
/** `void`: dropped, and not read until the customer is known. `awaited`: the
 * next read brings them. */
let amounts: 'known' | 'void' | 'awaited' = 'known';

const listeners = new Set<CartStoreListener>();

// One that throws is reported to the page's error handling and stops neither the
// others nor the caller, as in the session store.
function emit() {
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}

function buildLineSync(): Record<string, CartLineSyncState> {
  const visibleLineIds = new Set(state.cart?.lines.map((line) => line.id) ?? []);
  const lineSync: Record<string, CartLineSyncState> = {};

  for (const [lineId, { error, holdsCheckout }] of failedLines) {
    if (!visibleLineIds.has(lineId)) continue;
    lineSync[lineId] = {
      status: 'failed',
      error,
      ...(holdsCheckout ? {} : { canCheckout: true }),
      ...(serverIdFor(lineId) === null && optimisticInputs.has(lineId) ? { notAdded: true } : {}),
    };
  }

  return lineSync;
}

/** The cart with the totals of what is in it: a line whose add failed is not. */
function withoutFailedAdds(cart: CartSnapshot | null, lineSync: CartStoreState['lineSync']) {
  if (!cart?.lines.some((line) => lineSync[line.id]?.notAdded)) return cart;
  return { ...cart, ...totalsOf(cart.lines.filter((line) => !lineSync[line.id]?.notAdded)) };
}

/** The cart while its amounts are dropped. A promotion's nudge names one too. */
function withoutAmounts(cart: CartSnapshot): CartSnapshot {
  const wait = customerWait();
  const lines = cart.lines.map((line) => ({
    ...line,
    unitPrice: 0,
    priceStatus: wait ?? line.priceStatus ?? ('loading' as const),
  }));
  const promotions = cart.promotions?.filter((promotion) => promotion.applied);
  return editedCart({ ...cart, lines, promotions, subtotal: 0 });
}

function setState(nextState: Partial<CartStoreState>) {
  state = { ...state, ...nextState };
  if (nextState.cart && amounts !== 'known') state.cart = withoutAmounts(nextState.cart);
  const lineSync = buildLineSync();
  const cart = withoutFailedAdds(state.cart, lineSync);
  const isCartNew = 'cart' in nextState || cart !== state.cart;
  state = { ...state, cart, lineSync };
  // Mirror the live count to localStorage whenever the cart changes, so the next
  // cold load can show it immediately (see persistedItemCount).
  if (isCartNew) {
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
    ...totalsOf(active),
    updatedAt: new Date().toISOString(),
  };
}

/** The platform's line for a displayed one, in its cart. A line whose add failed
 * is not in there, and stays as it is. */
function serverLineIn(serverCart: CartSnapshot) {
  const byId = new Map(serverCart.lines.map((line) => [line.id, line]));
  return (line: CartLine) => {
    const serverId = serverIdFor(line.id);
    if (serverId !== null) return byId.get(serverId);
    return optimisticInputs.has(line.id) ? line : undefined;
  };
}

function setPriceStatus(from: CartPriceStatus, to: CartPriceStatus) {
  const { cart } = state;
  if (!cart?.lines.some((line) => line.priceStatus === from)) return;
  const lines = cart.lines.map((line) =>
    line.priceStatus === from ? { ...line, priceStatus: to } : line,
  );
  setState({ cart: { ...cart, lines } });
}

function isOutboxIdle() {
  return pendingQuantity.size === 0 && drainingLines.size === 0 && drainTimers.size === 0;
}

/** The displayed cart's contents changed: any quote so far is out of date, and
 * so is a read under way. */
function bumpCartGeneration() {
  cartGeneration += 1;
  refreshPromise = null;
}

/** An edited cart keeps its promotions' names and nudges, not the quote's amounts. */
function editedCart({ quote: _quote, ...cart }: CartSnapshot): CartSnapshot {
  if (!cart.promotions) return cart;
  return { ...cart, promotions: withoutQuotedSavings(cart.promotions) };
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
    lineCount: currentCart().lines.filter((line) => serverIdFor(line.id) !== null).length,
    hasPromotions: (state.cart?.promotions?.length ?? 0) > 0,
    outboxIdle: isOutboxIdle(),
    cartGeneration,
    quotedGeneration: quoted,
  });
}

/** Imperative shell around decidePromotionQuote: clears stale promotions, or
 * reads the cart with its quote. Safe to call after any state change. */
function syncPromotions() {
  if (!state.isConfigured || hasPageSignedOut()) return;
  const decision = promotionDecision(quotedGeneration);
  if (decision === 'clear' && state.cart)
    setState({ cart: { ...state.cart, promotions: [], quote: undefined } });
  if (decision === 'quote') readCartAgain();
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

/** What the shopper reads of a failed change: the text the store wrote for them,
 * or, for a server failure, no answer, or one without a text, the kit's sentence. */
function failedChange(error: unknown): CartErrorPayload {
  const payload = toCartErrorPayload(error);
  const isStoreText =
    error instanceof CartRequestError && !error.isTechnical && (error.status ?? 0) < 500;
  return isStoreText ? payload : { ...payload, message: CHANGE_NOT_SAVED };
}

function markLineFailed(
  lineId: string,
  error: unknown,
  holdsCheckout: LineFailure['holdsCheckout'] = 'until-read',
) {
  const payload = failedChange(error);
  failedLines.set(lineId, { error: payload, holdsCheckout });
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
    if (askedQuantity.get(id) === quantity) markLineFailed(id, error, 'until-changed');
  }
}

function clearLineState(lineId: string) {
  failedLines.delete(lineId);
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

/** The add is written: from here its line is addressed by its server id and
 * never added again. Without an id the next cart read brings the line. */
function noteWritten(optId: string, serverId: string | undefined) {
  if (serverId) serverLineIds.set(optId, serverId);
  optimisticInputs.delete(optId);
  clearLineState(optId);
}

/** Learn from the add's answer what the platform names on the line it wrote: its
 * id (later edits and checkout target it), its price, what a bundle holds, a
 * ticket's event, and a gift card's or configured bundle's title. A product line
 * keeps its CMS title, and a line without platform components its caption. The
 * local quantity stays. */
function adoptServerLine(optId: string, input: CartAddInput, serverCart: CartAddResult) {
  const serverLine = findAddedServerLine(input, serverCart);
  noteWritten(optId, serverLine?.id ?? serverCart.addedLineId);
  const { cart } = state;
  if (!cart || !serverLine) return;
  const { unitPrice, priceStatus, components, event, title } = serverLine;
  const takesTitle = settlesOnAnswer(input) && title.trim() !== '';
  const lines = cart.lines.map((line) =>
    line.id === optId
      ? {
          ...line,
          unitPrice,
          priceStatus,
          ...(components ? { components } : {}),
          ...(event ? { event } : {}),
          ...(takesTitle ? { title } : {}),
        }
      : line,
  );
  setState({ cart: withLines(cart, lines) });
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
  const payload = failedChange(error);
  bumpCartGeneration();
  if (quantityBefore <= 0) {
    optimisticInputs.delete(localId);
    serverLineIds.delete(localId);
    failedLines.delete(localId);
    setState({
      cart: editedCart(applyRemoveItem(cart, localId)),
      error: payload,
    });
  } else {
    failedLines.delete(localId);
    setState({
      cart: editedCart(applyUpdateItem(cart, localId, quantityBefore)),
      error: payload,
    });
  }
  rejectPendingAdds(localId, new CartRequestError(payload));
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

function takesChanges() {
  return state.isConfigured && !state.isSigningOut;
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
      const failed = failedLines.get(localId);
      if (failed) rejectPendingAdds(localId, new CartRequestError(failed.error));
      else resolvePendingAdds(localId);
    }
    if (!pendingQuantity.has(localId) && !failedLines.has(localId)) {
      clearLineState(localId);
    }
    readCartAgain();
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

/** One read follows the last change, so the adapter's own is left out if it can. */
function writeQuantity(serverId: string, quantity: number): Promise<unknown> {
  if (adapter.writeQuantity) return adapter.writeQuantity(serverId, quantity);
  return quantity <= 0 ? adapter.removeItem(serverId) : adapter.updateItem(serverId, quantity);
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
          adoptServerLine(localId, input, serverCart);
        } catch (error) {
          if (isStale()) return;
          // Stored, and only not read: the line stays, and is not sent again.
          if (error instanceof CartUnreadError) {
            noteWritten(localId, error.lineId);
            setPriceStatus('loading', 'failed');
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
        await writeQuantity(serverId, target).catch((error: unknown) => {
          // Stored, and only not read.
          if (!(error instanceof CartUnreadError)) throw error;
        });
        if (isStale()) return;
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

/** Writes every change that waits, and resolves once none is under way. */
async function finishChanges() {
  flushScheduledDrains();

  while (drainingLines.size > 0 || drainTimers.size > 0) {
    flushScheduledDrains();
    await Promise.allSettled([...drainingLines.values()]);
  }
}

async function waitForWritableCart() {
  await finishChanges();
  if ([...failedLines.values()].some((failure) => failure.holdsCheckout)) {
    throw blockedCheckoutError();
  }
}

/** Forgets everything held beside the displayed cart: queued and failed writes,
 * the lines and inputs kept for them, a checkout under way and the quote. An
 * add still waiting for its answer rejects with `error`. */
function forgetPendingWork(error: CartRequestError) {
  checkoutWrites = 0;
  checkoutsGone = 0;
  serverLineIds.clear();
  optimisticInputs.clear();
  pendingQuantity.clear();
  for (const timeout of drainTimers.values()) globalThis.clearTimeout(timeout);
  drainTimers.clear();
  drainingLines.clear();
  failedLines.clear();
  removedLineSnapshots.clear();
  for (const lineId of [...pendingAdds.keys()]) rejectPendingAdds(lineId, error);
  quotedGeneration = null;
  refreshPromise = null;
}

/** A read whose failure the state already says. */
function readCartAgain() {
  cartStore.refresh().catch(() => {});
}

async function readCart(version: number): Promise<CartSnapshot> {
  const generation = cartGeneration;
  const cartToken = cartTokenInUse();
  const isFirst = state.cart === null;
  if (isFirst) setState({ error: null, isLoading: true });

  // The quote is asked beside the cart and shown with it, or not at all.
  const quoteRead = promotionDecision(null) === 'quote' ? readQuoteOrNull() : undefined;
  const [answer, quote] = await Promise.all([
    adapter.getCart().then(
      (serverCart) => ({ serverCart }),
      (error: unknown) => ({ error }),
    ),
    quoteRead,
  ]);

  if (hasPageSignedOut() || version !== adapterVersion) return currentCart();
  // Overtaken by a change, which is followed by a read of its own.
  if (generation !== cartGeneration) {
    if (!refreshPromise) setState({ isLoading: false });
    return currentCart();
  }
  // Another tab changed the page's cart: read that one.
  if (cartToken !== cartTokenInUse()) {
    refreshPromise = null;
    return cartStore.refresh();
  }
  if ('error' in answer) {
    if (isFirst) {
      setState({ error: toCartErrorPayload(answer.error), isLoading: false });
      throw answer.error;
    }
    console.error('[storefront] cart read failed', answer.error);
    setPriceStatus('loading', 'failed');
    // What a change made of the amounts isn't known.
    if (readGeneration !== cartGeneration)
      setState({ cart: { ...currentCart(), subtotalFailed: true } });
    return currentCart();
  }

  const { serverCart } = answer;
  bumpCartGeneration();
  if (amounts === 'awaited') amounts = 'known';
  const before = currentCart();
  const cart = {
    ...takeServerCart(editedCart(before), serverCart, serverLineIn(serverCart)),
    subtotalFailed: undefined,
  };
  // The same wine added again is a new line, so what was kept for it is forgotten.
  for (const { id } of before.lines) {
    if (cart.lines.some((line) => line.id === id)) continue;
    serverLineIds.delete(id);
    failedLines.delete(id);
  }
  for (const [id, failure] of failedLines)
    if (failure.holdsCheckout === 'until-read' && serverIdFor(id) !== null)
      failedLines.set(id, { ...failure, holdsCheckout: false });
  if (quote) quotedGeneration = cartGeneration;
  readGeneration = cartGeneration;
  setState({
    cart: quoteRead ? { ...cart, promotions: quote?.promotions ?? [], quote: quote?.totals } : cart,
    isLoading: false,
  });
  // Only a line whose add failed still waits for a price.
  setPriceStatus('loading', 'failed');
  // The sheet opened, or the first line came, while this read ran without a quote.
  if (!quoteRead) syncPromotions();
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
      readGeneration = cartGeneration;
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
   * is open. While a change waits or is under way it reads nothing: the cart is
   * read once the changes are through. Nor does it while the page finds out who
   * is signed in (`customerWait`), unless there is no cart yet. Rejects only when
   * there was no cart to show yet; a later read that fails changes nothing. */
  async refresh() {
    if (!state.isConfigured) return currentCart();
    if (hasPageSignedOut()) return currentCart();
    if (refreshPromise) return refreshPromise;
    if (!isOutboxIdle()) return currentCart();
    if (amounts === 'void' && state.cart) return currentCart();

    const read = readCart(adapterVersion).finally(() => {
      if (refreshPromise === read) refreshPromise = null;
    });
    refreshPromise = read;
    return read;
  },

  /** Try again, after a cart or a line's price didn't load. */
  retryRead() {
    // The cart is read once the store has said who is signed in.
    if (amounts === 'void') return customerSessionStore.retryRead();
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
    if (!takesChanges()) return Promise.reject(cartNotReadyError());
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
    // A line whose add was written is never added again (`noteWritten`).
    if (!existing || optimisticInputs.has(localId)) {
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
    if (!takesChanges()) return Promise.reject(cartNotReadyError());
    if (quantity <= 0) return cartStore.removeItem(lineId);
    const fixed = currentCart().lines.find((line) => line.id === lineId)?.quantityFixed === true;
    if (fixed) return Promise.reject(quantityFixedError());
    failedLines.delete(lineId);
    bumpCartGeneration();
    setState({ cart: editedCart(applyUpdateItem(currentCart(), lineId, quantity)), error: null });
    pendingQuantity.set(lineId, quantity);
    scheduleDrainLine(lineId);
    syncPromotions();
    return Promise.resolve(state.cart as CartSnapshot);
  },

  removeItem(lineId: string) {
    if (hasPageSignedOut()) return Promise.reject(signedOutCartAction());
    if (!takesChanges()) return Promise.reject(cartNotReadyError());
    const line = currentCart().lines.find((cartLine) => cartLine.id === lineId);
    if (line) removedLineSnapshots.set(lineId, line);
    failedLines.delete(lineId);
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
    if (!takesChanges()) throw cartNotReadyError();
    beginCheckout();
    let asked: readonly CartLine[] = [];
    // Sign out ends a checkout under way: it is not sent, or not gone to.
    const pressedBefore = signOutsPressed;
    const refuseAfterPress = () => {
      refuseCartAfterSignOut();
      if (signOutsPressed !== pressedBefore) throw cartNotReadyError();
    };
    try {
      await waitForWritableCart();
      refuseAfterPress();
      asked = currentCart().lines;
      const acquisition = readStoredAcquisition();
      const { url } = await adapter.createCheckout(checkoutInputOf(acquisition));
      refuseAfterPress();
      window.location.href = appendUtmToUrl(url, acquisition.utm);
      checkoutsGone += 1;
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

noteCartLock({
  close() {
    signOutsPressed += 1;
    setState({ isSigningOut: true });
    return isOutboxIdle() ? undefined : finishChanges();
  },
  reopen() {
    signOutsAnswered += 1;
    setState({ isSigningOut: signOutsPressed > signOutsAnswered });
  },
});

// A page that has signed out holds nothing of that customer's cart. (A cart the
// sign-out left with the visitor is read again after the reload.)
onPageSignedOut(() => {
  forgetPendingWork(signedOutCartError());
  setState({ cart: emptySnapshot(), error: null, isLoading: false, isMutating: false });
});

customerSessionStore.subscribe(() => {
  if (customerWait()) {
    amounts = 'void';
    if (!state.cart) return;
    bumpCartGeneration();
    setState({ cart: state.cart });
  } else if (amounts === 'void') {
    amounts = 'awaited';
    bumpCartGeneration();
    readCartAgain();
  }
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

  // The Back button brought the page back as it was left. A checkout that still
  // waits for its answer goes on.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    for (; checkoutsGone > 0; checkoutsGone -= 1) endCheckout();
  });
}
