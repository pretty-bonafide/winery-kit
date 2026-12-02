// What a sign-out means for the cart. Once this page has signed out
// (`hasPageSignedOut()`, storefront-api/page-sign-out.ts, set at the store's
// 2xx and never cleared while the document lives):
// - no cart token is written back to storage. A `POST /carts` that was in
//   flight when the sign-out landed would otherwise store a token for the cart
//   the signed-in customer used, and the next page load would show it;
// - no cart request is sent, and none in flight is answered: the cart adapter
//   and the cart store refuse with `CartRequestError` code `signed_out`.
// A document the navigation does not replace keeps the fact, so its cart needs
// a reload to work again. Nothing is tracked across requests, page loads or
// tabs.
//
// Internal: not exported from the `cart` entry point. `customerSessionStore`
// calls `endCartTokensForSignOut()`; the Storefront API cart adapter wraps its
// token storage with `guardCartTokenStorage()`.
import { hasPageSignedOut, resetPageSignOutForTests } from '../storefront-api/page-sign-out.js';
import { CartRequestError } from './cart-types.js';
import type { CartTokenStorage } from './storefront-api-cart-adapter.js';

// The storage each cart adapter on this page actually uses (a caller-supplied
// `tokenStorage` included): a sign-out removes the token from every one.
const adapterStorages = new Set<CartTokenStorage>();

/** Wraps an adapter's token storage: reads and clears pass through, a write
 * made after this page signed out is dropped. The storage is remembered so a
 * sign-out can remove its token. */
export function guardCartTokenStorage(storage: CartTokenStorage): CartTokenStorage {
  adapterStorages.add(storage);
  return {
    getCartToken: () => storage.getCartToken(),
    setCartToken(token: string) {
      if (hasPageSignedOut()) return;
      storage.setCartToken(token);
    },
    clearCartToken: () => storage.clearCartToken(),
  };
}

/** The store confirmed this page's sign-out (the caller has marked the page
 * signed out): the signed-out storefront's token is removed from `storage`
 * (the default storage under the storefront's key, which a page with no cart
 * still holds) and from every cart adapter's storage on this page. A storage
 * that throws while clearing is logged and may keep its token; the others are
 * still cleared, and the sign-out still completes. */
export function endCartTokensForSignOut(storage: CartTokenStorage): void {
  for (const each of [storage, ...adapterStorages]) {
    try {
      each.clearCartToken();
    } catch (error) {
      console.error('[storefront] sign-out could not remove the cart token from storage', error);
    }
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

/** Tests only: a fresh page (no sign-out, no adapter storages). */
export function resetCartTokenSignOutForTests(): void {
  resetPageSignOutForTests();
  adapterStorages.clear();
}
