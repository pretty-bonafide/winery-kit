// The one page-wide fact a sign-out leaves behind: this document has signed
// out. It becomes true at the store's 2xx to a `signOut()` on this page,
// through any session store instance, and is never reset while the document
// lives: the next page load starts with a fresh module.
//
// From that moment until the document unloads, every kit store honours it:
//  1. nothing new is sent: no session read, purchase-context read, product-card
//     commerce read or cart request (a read keeps the current snapshot; a cart
//     write rejects with `CartRequestError` code `signed_out`);
//  2. nothing in flight is applied: an answer that lands after the moment
//     changes no store;
//  3. no cart token storage is touched by the kit: no token is written back,
//     and no late cart answer clears one (another tab may have saved a new
//     cart's token under the same key);
//  4. every session store on the page reads `anonymous` (each one is told at
//     the moment, `onPageSignedOut`); everything else keeps what it showed,
//     and a reload makes the page work again. A cart action the visitor starts
//     (an add, a quantity change, a removal, a checkout) reloads the page for
//     them (`reloadSignedOutPage`).
//
// Its scope is the kit's background requests, applied answers and token
// writes. A navigation the visitor starts (a sign-in, the reload above) is not
// one of them.
//
// Usually the page reloads or navigates away at once. The fact is for a
// document that outlives its own sign-out (the target answered 204, the
// visitor stopped the navigation, or an answer was still in flight).
//
// Internal: not exported from any entry point. `createCustomerSessionStore`
// marks it and registers each instance; the stores, the clients and the cart
// adapter read it.

let signedOut = false;
// Whether the reload a cart action asks for has been started: one per document.
let reloadStarted = false;
const signedOutListeners = new Set<() => void>();

/** True from this page's successful sign-out until the document unloads. */
export function hasPageSignedOut(): boolean {
  return signedOut;
}

/** The store answered this page's sign-out with its 2xx. Never undone. Every
 * listener registered with `onPageSignedOut` is told once, at this moment;
 * one that throws is rethrown asynchronously and stops no other. */
export function markPageSignedOut(): void {
  if (signedOut) return;
  signedOut = true;
  for (const listener of signedOutListeners) {
    try {
      listener();
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}

/** Runs `listener` once, when this page signs out. Each session store instance
 * registers at creation so all of them publish `anonymous` together. */
export function onPageSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener);
  return () => {
    signedOutListeners.delete(listener);
  };
}

/** A cart action the visitor started on a page that has signed out: reload the
 * page, the documented remedy, once per document. Does nothing before the
 * sign-out or outside a browser. */
export function reloadSignedOutPage(): void {
  if (!signedOut || reloadStarted || typeof window === 'undefined') return;
  reloadStarted = true;
  window.location.reload();
}

/** Tests only: a fresh page. Registered listeners stay (the shared session
 * store registers once, at module load). */
export function resetPageSignOutForTests(): void {
  signedOut = false;
  reloadStarted = false;
}
