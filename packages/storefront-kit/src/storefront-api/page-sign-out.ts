// The one page-wide fact a sign-out leaves behind: this document has signed
// out. It becomes true at the store's 2xx to this page's `signOut()` and is
// never reset while the document lives: the next page load starts with a fresh
// module.
//
// From that moment until the document unloads, every kit store honours it:
//  1. nothing new is sent: no session read, purchase-context read, product-card
//     commerce read or cart request (a read keeps the current snapshot; a cart
//     write rejects with `CartRequestError` code `signed_out`);
//  2. nothing in flight is applied: an answer that lands after the moment
//     changes no store;
//  3. no cart token is written back to storage;
//  4. the shared session reads `anonymous`; everything else keeps what it
//     showed, and a reload makes the page work again.
//
// Usually the page reloads or navigates away at once. The fact is for a
// document that outlives its own sign-out (the target answered 204, the
// visitor stopped the navigation, or an answer was still in flight).
//
// Internal: not exported from any entry point. `customerSessionStore` marks it;
// the stores, the clients and the cart adapter read it.

let signedOut = false;

/** True from this page's successful sign-out until the document unloads. */
export function hasPageSignedOut(): boolean {
  return signedOut;
}

/** The store answered this page's sign-out with its 2xx. Never undone. */
export function markPageSignedOut(): void {
  signedOut = true;
}

/** Tests only: a fresh page. */
export function resetPageSignOutForTests(): void {
  signedOut = false;
}
