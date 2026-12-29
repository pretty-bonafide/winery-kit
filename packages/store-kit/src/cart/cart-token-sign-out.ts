// What a sign-out means for the cart. Once this page has signed out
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
// calls `cartTokenForSignOut()` and `endCartTokenForSignOut()`; the Storefront API cart adapter wraps its
// token storage with `guardCartTokenStorage()`.
import {
  hasPageSignedOut,
  reloadSignedOutPage,
  resetPageSignOutForTests,
} from '../storefront-api/page-sign-out.js';
import { CartRequestError } from './cart-types.js';
import type { CartTokenStorage } from './storefront-api-cart-adapter.js';

// The storage each cart adapter on this page actually uses (a caller-supplied
// `tokenStorage` included): a sign-out removes the token from every one.
const adapterStorages = new Set<CartTokenStorage>();

/** Wraps an adapter's token storage. Until this page signs out every call
 * passes through; from then on the adapter does not touch the storage at all:
 * a read finds no token, and a write or a clear is dropped (the sign-out
 * itself clears the unwrapped storage, `endCartTokenForSignOut`). The storage
 * is remembered so a sign-out can send and remove its token. */
export function guardCartTokenStorage(storage: CartTokenStorage): CartTokenStorage {
  adapterStorages.add(storage);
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

/** The token of the cart this page holds, for the sign-out to send: from
 * `storage` (the default storage under the storefront's key, which a page with
 * no cart still holds), else from a cart adapter's own storage. */
export function cartTokenForSignOut(storage: CartTokenStorage): string | undefined {
  for (const each of [storage, ...adapterStorages]) {
    try {
      const token = each.getCartToken();
      if (token) return token;
    } catch (error) {
      console.error('[storefront] sign-out could not read the cart token from storage', error);
    }
  }
  return undefined;
}

/** The sign-out ended the cart of `sentToken` (the caller has marked the page
 * signed out): the token is removed from `storage` and from every cart
 * adapter's storage on this page, each only while it still holds that token,
 * since another tab may have started a new cart meanwhile. A storage that
 * throws is logged and may keep its token; the others are still cleared, and
 * the sign-out still completes. */
export function endCartTokenForSignOut(storage: CartTokenStorage, sentToken: string): void {
  for (const each of [storage, ...adapterStorages]) {
    try {
      if (each.getCartToken() === sentToken) each.clearCartToken();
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

/** What a cart action the visitor started (an add, a quantity change, a
 * removal, a checkout) settles with on a page that has signed out: the page is
 * reloaded for them, once per document (the documented remedy), and the action
 * rejects with `signedOutCartError()`. Background calls never reload. */
export function signedOutCartAction(): CartRequestError {
  reloadSignedOutPage();
  return signedOutCartError();
}

/** Tests only: a fresh page (no sign-out, no adapter storages). */
export function resetCartTokenSignOutForTests(): void {
  resetPageSignOutForTests();
  adapterStorages.clear();
}
