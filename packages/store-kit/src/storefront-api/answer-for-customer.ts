import { customerSessionStore } from './customer-session-store.js';

/** What the store answered about this customer's own prices, or null when there
 * is no answer, or it is a visitor's: retail then says nothing about them, and
 * the sign-in may be over. */
export function answerForCustomer<Answer extends { signedIn?: boolean }>(
  answer: Answer | null,
): Answer | null {
  if (answer?.signedIn !== false) return answer;
  customerSessionStore.recheck();
  return null;
}
