// What a sign-out keeps in local storage beside the cart token, and what its
// answer decides.
//
// The store moves the cart into the customer's account before it ends the
// sign-in. So `not_signed_in` means "nobody was signed in, the cart is still
// the visitor's" on a first try, and "the earlier try went through, only its
// answer was lost" on a retry. The note tells the two apart: it holds the cart
// token of a try that got no confirmation.
//
// Internal: not exported from any entry point.
const UNCONFIRMED_KEY = 'pg_sign_out_unconfirmed_v1';
const SIGNED_OUT_KEY = 'pg_signed_out_at_v1';

/** Whether a confirmed sign-out ends the cart whose token it sent. `cart` is
 * the store's answer, absent from an older store that does not move carts. */
export function endsSentCart(cart: string | undefined, isRetry: boolean): boolean {
  return cart !== 'not_signed_in' || isRetry;
}

/** Whether a failed sign-out is known to have changed nothing on the store.
 * From 500 up, or with no status at all, it may have happened. */
export function isRefusal(status: number | undefined): boolean {
  return status !== undefined && status < 500;
}

// Local storage may be unavailable; a sign-out must still go out.
function withLocalStorage<T>(run: (storage: Storage) => T): T | undefined {
  try {
    return typeof window === 'undefined' ? undefined : run(window.localStorage);
  } catch (error) {
    console.error('[storefront] sign-out could not use local storage', error);
    return undefined;
  }
}

/** Notes a try with `cartToken` before it is sent, so the note is there after a
 * lost answer or a closed page. True when an earlier try with this same token
 * got no confirmation. */
export function noteSignOutTry(cartToken: string | undefined): boolean {
  if (cartToken === undefined) return false;
  const noted = withLocalStorage((storage) => {
    const isRetry = storage.getItem(UNCONFIRMED_KEY) === cartToken;
    storage.setItem(UNCONFIRMED_KEY, cartToken);
    return isRetry;
  });
  return noted ?? false;
}

/** The try with `cartToken` was answered. Another try's note stays. */
export function forgetSignOutTry(cartToken: string | undefined): void {
  withLocalStorage((storage) => {
    if (storage.getItem(UNCONFIRMED_KEY) === cartToken) storage.removeItem(UNCONFIRMED_KEY);
  });
}

/** Tells this site's other open tabs that the sign-in is over. */
export function tellOtherTabsSignedOut(): void {
  withLocalStorage((storage) => storage.setItem(SIGNED_OUT_KEY, String(Date.now())));
}

/** Differs once a tab of this site, this one included, has signed out since. */
export function lastSignOut(): string | null {
  return withLocalStorage((storage) => storage.getItem(SIGNED_OUT_KEY)) ?? null;
}

/** Whether a `storage` event is another tab's `tellOtherTabsSignedOut()`. */
export function isOtherTabSignOut(event: Pick<StorageEvent, 'key' | 'newValue'>): boolean {
  return event.key === SIGNED_OUT_KEY && event.newValue !== null;
}
