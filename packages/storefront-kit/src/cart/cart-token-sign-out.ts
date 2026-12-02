// The one guard a sign-out needs on the cart: between the store's 2xx and the
// document unloading (`signOut()` reloads or navigates), nothing may write a
// cart token back to storage. A `POST /carts` that was in flight when the
// sign-out landed would otherwise store a token for the cart the signed-in
// customer used, and the next page load would show it.
//
// The guard is one in-memory flag for this page, set only once the store has
// ended the sign-in, and never cleared: the next page starts with a fresh
// module. A document the navigation does not replace keeps it, so its cart
// needs a reload to work again. It tracks nothing across requests, page loads
// or tabs.
//
// Internal: not exported from the `cart` entry point. `customerSessionStore`
// calls `endCartTokensForSignOut()`; the Storefront API cart adapter wraps its
// token storage with `guardCartTokenStorage()`.
import type { CartTokenStorage } from './storefront-api-cart-adapter.js';

let signingOut = false;
// The storage each cart adapter on this page actually uses (a caller-supplied
// `tokenStorage` included): a sign-out removes the token from every one.
const adapterStorages = new Set<CartTokenStorage>();

/** Wraps an adapter's token storage: reads and clears pass through, a write
 * made after a sign-out was confirmed on this page is dropped. The storage is
 * remembered so a sign-out can remove its token. */
export function guardCartTokenStorage(storage: CartTokenStorage): CartTokenStorage {
  adapterStorages.add(storage);
  return {
    getCartToken: () => storage.getCartToken(),
    setCartToken(token: string) {
      if (signingOut) return;
      storage.setCartToken(token);
    },
    clearCartToken: () => storage.clearCartToken(),
  };
}

/** The store confirmed a sign-out: from now until the page unloads no cart
 * token is written, and the signed-out storefront's token is removed from
 * `storage` (the default storage under the storefront's key, which a page with
 * no cart still holds) and from every cart adapter's storage on this page. A
 * storage that throws is logged; the others are still cleared, and the page
 * still reloads or navigates. */
export function endCartTokensForSignOut(storage: CartTokenStorage): void {
  signingOut = true;
  for (const each of [storage, ...adapterStorages]) {
    try {
      each.clearCartToken();
    } catch (error) {
      console.error('[storefront] sign-out could not remove the cart token from storage', error);
    }
  }
}

/** Tests only: a fresh page. */
export function resetCartTokenSignOutForTests(): void {
  signingOut = false;
  adapterStorages.clear();
}
