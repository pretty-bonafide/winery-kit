// What a sign-out means for the cart. From the press until the store's answer
// (`signOutAfterCartChanges()`):
// - the cart store's changes that wait or are under way finish first, for three
//   seconds at most. Only then is the cart token read and the sign-out sent, so
//   the first bottle of all goes into the account too;
// - a change the visitor starts meanwhile waits for the answer, and once the
//   sign-out is sent so does every cart write and new token. If the sign-out
//   fails they go on; if not, they are dropped as below.
//
// Once this page has signed out
// (`hasPageSignedOut()`, storefront-api/page-sign-out.ts, set at the store's
// 2xx and never cleared while the document lives):
// - no cart adapter touches its token storage, writes and clears alike. A
//   `POST /carts` that was in flight when the sign-out landed would otherwise
//   store a token for the cart the signed-in customer used, and the next page
//   load would show it; a late `404` or rejected-token `401` would otherwise
//   clear a token another tab has since saved under the same key. The exported
//   local storage helper drops its writes too;
// - no cart request is sent, and none in flight is answered: the cart adapter
//   and the cart store refuse with `CartRequestError` code `signed_out`;
// - a cart action the visitor starts on the cart store (an add, a quantity
//   change, a removal, a checkout) reloads the page, once, and still rejects.
// A document the navigation does not replace keeps the fact, so its cart needs
// a reload to work again. Nothing is tracked across requests, page loads or
// tabs.
//
// Internal: not exported from the `cart` entry point. `customerSessionStore`
// calls the `…ForSignOut()` functions, the cart store `noteCartAdapterInUse()`; the Storefront API cart adapter wraps its
// token storage with `guardCartTokenStorage()`.
import {
  hasPageSignedOut,
  reloadSignedOutPage,
  resetPageSignOutForTests,
} from '../storefront-api/page-sign-out.js';
import { type CartAdapter, CartRequestError } from './cart-types.js';
import type { CartTokenStorage } from './storefront-api-cart-adapter.js';

// Where each cart adapter keeps its token (a caller-supplied `tokenStorage`
// included), and which of them the cart store uses now.
const storageOfAdapter = new WeakMap<CartAdapter, CartTokenStorage>();
let storageInUse: CartTokenStorage | undefined;

/** How long a sign-out waits for the cart changes under way. */
const CART_CHANGES_DEADLINE_MS = 3000;

/** Sign-outs from the press, and from the request, until the answer. */
const pressed = new Set<Promise<unknown>>();
const sent = new Set<Promise<unknown>>();

function during<T>(signOuts: Set<Promise<unknown>>, signOut: Promise<T>): Promise<T> {
  signOuts.add(signOut);
  const forget = () => signOuts.delete(signOut);
  signOut.then(forget, forget);
  return signOut;
}

async function answered(signOuts: Set<Promise<unknown>>) {
  while (signOuts.size > 0) await Promise.allSettled([...signOuts]);
}

let finishCartChanges: () => Promise<unknown> | undefined = () => undefined;

/** The cart store's: writes what waits, and resolves once nothing is under way.
 * Undefined when there is nothing to write. */
export function noteCartChanges(finish: typeof finishCartChanges): void {
  finishCartChanges = finish;
}

/** Runs `signOut`, which reads the cart token first of all, once the cart
 * changes under way are through or their time is up. */
export function signOutAfterCartChanges<T>(signOut: () => Promise<T>): Promise<T> {
  const changes = finishCartChanges();
  const send = () => during(sent, signOut());
  if (!changes) return during(pressed, send());
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const timeUp = new Promise<void>((resolve) => {
    deadline = setTimeout(resolve, CART_CHANGES_DEADLINE_MS);
  });
  return during(
    pressed,
    Promise.race([changes, timeUp]).then(() => {
      clearTimeout(deadline);
      return send();
    }),
  );
}

/** Whether Sign out was pressed and not answered yet. */
export function isSigningOut(): boolean {
  return pressed.size > 0;
}

/** Runs a change the visitor starts while a sign-out is under way: once it has
 * failed, or not at all. */
export async function afterSignOut<T>(change: () => Promise<T>): Promise<T> {
  await answered(pressed);
  refuseCartAfterSignOut();
  return change();
}

/** Holds a cart write, or a new token, while a sign-out is on its way. */
export async function holdDuringSignOut(): Promise<void> {
  await answered(sent);
}

/** Wraps an adapter's token storage. Until this page signs out every call
 * passes through; from then on the adapter does not touch the storage at all:
 * a read finds no token, and a write or a clear is dropped (the sign-out
 * itself clears the unwrapped storage, `endCartTokenForSignOut`). */
export function guardCartTokenStorage(storage: CartTokenStorage): CartTokenStorage {
  return {
    getCartToken: () => (hasPageSignedOut() ? null : storage.getCartToken()),
    setCartToken(token: string) {
      if (hasPageSignedOut()) return;
      storage.setCartToken(token);
    },
    clearCartToken() {
      if (hasPageSignedOut()) return;
      storage.clearCartToken();
    },
  };
}

/** A cart adapter keeps its token in `storage`. */
export function noteAdapterTokenStorage(adapter: CartAdapter, storage: CartTokenStorage): void {
  storageOfAdapter.set(adapter, storage);
}

/** The cart store uses `adapter` from now on: its cart is the page's cart. */
export function noteCartAdapterInUse(adapter: CartAdapter): void {
  storageInUse = storageOfAdapter.get(adapter);
}

/** The token of the page's cart now, to notice that it changed. `null` when
 * there is none or the storage throws. */
export function cartTokenInUse(): string | null {
  try {
    return storageInUse?.getCartToken() ?? null;
  } catch {
    return null;
  }
}

/** Where the token of this page's cart is, for the sign-out to send and remove:
 * the storage of the adapter the cart store uses now. `siteStorage`, the one
 * under the site's configured key, serves a page with no cart runtime (or with
 * an adapter the kit did not make). */
export function cartTokenStorageForSignOut(siteStorage: CartTokenStorage): CartTokenStorage {
  return storageInUse ?? siteStorage;
}

/** The token to send. A storage that throws is logged and counts as empty. */
export function readCartTokenForSignOut(storage: CartTokenStorage): string | undefined {
  try {
    return storage.getCartToken() || undefined;
  } catch (error) {
    console.error('[storefront] sign-out could not read the cart token from storage', error);
    return undefined;
  }
}

/** The sign-out ended the page's cart (the caller has marked the page signed
 * out): no token stays, not even one that another tab has saved since the
 * sign-out was sent, for that cart was the signed-out customer's too. A storage
 * that throws is logged and may keep its token; the sign-out still completes. */
export function endCartTokenForSignOut(storage: CartTokenStorage): void {
  try {
    storage.clearCartToken();
  } catch (error) {
    console.error('[storefront] sign-out could not remove the cart token from storage', error);
  }
}

/** What a cart call settles with once this page has signed out. */
export function signedOutCartError(): CartRequestError {
  return new CartRequestError({
    code: 'signed_out',
    message: 'You signed out on this page. Reload it to use the cart.',
    recoverable: false,
  });
}

/** Throws `signedOutCartError()` once this page has signed out: no cart
 * request is sent and no answer is used from then on. */
export function refuseCartAfterSignOut(): void {
  if (hasPageSignedOut()) throw signedOutCartError();
}

/** What a cart action the visitor started (an add, a quantity change, a
 * removal, a checkout) settles with on a page that has signed out: the page is
 * reloaded for them, once per document (the documented remedy), and the action
 * rejects with `signedOutCartError()`. Background calls never reload. */
export function signedOutCartAction(): CartRequestError {
  reloadSignedOutPage();
  return signedOutCartError();
}

/** Tests only: a fresh page (no sign-out, no cart adapter in use). */
export function resetCartTokenSignOutForTests(): void {
  resetPageSignOutForTests();
  pressed.clear();
  sent.clear();
  storageInUse = undefined;
}
