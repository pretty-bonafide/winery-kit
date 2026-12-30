import { customerSessionStore } from './customer-session-store.js';

/** Whether the customer's own amounts wait to hear who is signed in, on a page
 * that was left and came back: `loading` until the store answers, `failed` when
 * it didn't, null when nothing waits (always for a visitor, and for a winery
 * without custom prices). What was read before is then dropped: somebody else
 * may have been signed in. Once the wait is over it is read again. */
export function customerWait(): 'loading' | 'failed' | null {
  const { status, customPrices } = customerSessionStore.getSnapshot();
  if (status !== 'authenticated' || !customPrices || customPrices === 'on') return null;
  return customPrices === 'failed' ? 'failed' : 'loading';
}
