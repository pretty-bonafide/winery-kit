// Another tab of this site signed out. A tab that shows a signed-in customer
// signs out too and reloads. A tab that shows a visitor has nothing of that
// customer: it only reads its cart again, since the sign-out may have moved the
// cart it shows. One handler per page, however many session stores it has.
//
// Internal: not exported from any entry point.
import { hasPageSignedOut, markPageSignedOut } from './page-sign-out.js';
import { isOtherTabSignOut } from './sign-out-try.js';

/** What the handler needs of a configured session store. */
export interface PageSession {
  getStatus(): 'pending' | 'authenticated' | 'anonymous' | 'unknown';
  /** Drops the session read under way, which may have been answered before the
   * sign-out, and asks again. */
  readAgain(): void;
  reload(): void;
}

const sessions = new Set<PageSession>();
const cartReaders = new Set<() => void>();

function onStorage(event: StorageEvent) {
  if (!isOtherTabSignOut(event) || hasPageSignedOut()) return;
  const open = [...sessions];
  const signedIn = open.find((session) => session.getStatus() === 'authenticated');
  if (signedIn) {
    markPageSignedOut();
    signedIn.reload();
    return;
  }
  for (const session of open) {
    if (session.getStatus() === 'pending') session.readAgain();
  }
  for (const readCart of cartReaders) readCart();
}

/** A session store was configured. Adding the same handler twice does nothing. */
export function hearOtherTabs(session: PageSession): void {
  if (typeof window === 'undefined') return;
  sessions.add(session);
  window.addEventListener('storage', onStorage);
}

/** A session store forgot its configuration. */
export function stopHearingOtherTabs(session: PageSession): void {
  sessions.delete(session);
}

/** The cart store registers how it reads its cart again. */
export function onCartMayBeGone(readCart: () => void): void {
  cartReaders.add(readCart);
}

/** Tests only: a fresh page. The cart store stays registered. */
export function resetOtherTabSignOutForTests(): void {
  sessions.clear();
}
