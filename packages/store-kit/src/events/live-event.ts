// Imperative shell: the browser's read of one event's price, seats and sales
// window. Every call asks the store: nothing is kept between views.
import type { StorefrontApiConfig } from '../storefront-api/config.js';
import type { TicketRead } from './event-view.js';
import { eventSchema } from './schemas.js';

export interface FetchTicketReadOptions extends StorefrontApiConfig {
  fetcher?: typeof fetch;
  /** Default 10,000. A read that takes longer has failed. */
  timeoutMs?: number;
}

/** Reads the event the page was built with, by its `id`. Never rejects: a 404
 * is `not-found`, and anything else that goes wrong is `failed`, with a console
 * line naming why. */
export async function fetchTicketRead(
  eventId: string,
  {
    baseUrl,
    publishableKey,
    fetcher = (input, init) => fetch(input, init),
    timeoutMs = 10_000,
  }: FetchTicketReadOptions,
): Promise<Exclude<TicketRead, { kind: 'loading' }>> {
  const url = `${baseUrl.replace(/\/+$/, '')}/events/${encodeURIComponent(eventId)}`;
  try {
    const response = await fetcher(url, {
      cache: 'no-store',
      credentials: 'omit',
      headers: { Accept: 'application/json', 'X-Publishable-Key': publishableKey },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status === 404) {
      console.error(`[storefront] event read -> 404, shown as closed ${url}`);
      return { kind: 'not-found' };
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { membersOnly, salesWindow, seatAvailability, ticketClasses } = eventSchema.parse(
      await response.json(),
    );
    return { kind: 'ready', membersOnly, salesWindow, seatAvailability, ticketClasses };
  } catch (error) {
    console.error(`[storefront] event read failed ${url}`, error);
    return { kind: 'failed' };
  }
}
