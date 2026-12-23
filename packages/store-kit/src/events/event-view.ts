// Functional core: what an event page shows, decided from the event it was
// built with, its live read, the shopper's quantities and a time. No clock, no
// fetch, no DOM. A component only draws the result.
import { formatUsdCents } from '../money.js';
import { EVENT_COPY } from './event-copy.js';
import type {
  LiveEvent,
  LiveTicketClass,
  PublicEvent,
  PublicEventSeatAvailability,
} from './schemas.js';

/** What a page is built with. It holds no price, seats or sales window: those
 * are read in the browser on each view, and so are the date and place, in case
 * they changed since. Plain JSON, so it can be an island's prop. */
export interface EventPage {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  location: { name: string; address: string | null };
  startsAt: string;
  /** Null when the winery stated no end. */
  endsAt: string | null;
  timezone: string;
  /** What the rows show while the live read is pending. */
  ticketNames: { id: string; name: string; note: string | null }[];
  /** The event on the hosted store, where a member signs in and buys. */
  storeUrl: string;
}

/** The live read, as the page holds it. */
export type TicketRead =
  | { kind: 'loading' }
  | { kind: 'failed' }
  /** The store no longer answers this event: paused, archived or cancelled. */
  | { kind: 'not-found' }
  | ({ kind: 'ready' } & LiveEvent);

/** Tickets chosen, by the ticket class's `productVariationId`. */
export type TicketQuantities = Readonly<Record<string, number>>;

export interface TicketRow {
  /** The ticket class's `productVariationId`. */
  id: string;
  name: string;
  /** Absent while the read is pending. */
  price?: string;
  admits?: string;
  note?: string;
  /** "Only N left" or "Sold out"; absent when there is nothing to say. */
  seats?: string;
  stepper?: {
    quantity: number;
    canAdd: boolean;
    canRemove: boolean;
    addLabel: string;
    removeLabel: string;
  };
}

export interface EventNotice {
  title: string;
  body?: string;
  action?: { kind: 'link'; label: string; href: string } | { kind: 'retry'; label: string };
}

/** A ticket class and how many of it the add-to-cart button adds. */
export interface ChosenTicket {
  ticketClass: LiveTicketClass;
  quantity: number;
}

export interface EventView {
  /** When and where the event is: the live read's answer once it is ready, so no
   * ticket sells under an old date, and until then what the page was built with. */
  when: string;
  where: { name: string; address: string | null };
  /** Null when there are no tickets to show. */
  rows: TicketRow[] | null;
  /** The live read has not answered yet. */
  pending: boolean;
  notice?: EventNotice;
  /** `chosen` is what a press adds; empty while the button is disabled. */
  button?: { label: string; enabled: boolean; chosen: ChosenTicket[] };
  problem?: string;
  hint?: string;
  shipping?: string;
}

/** The part of an event a page is built with. `storeUrl` is the event's page on
 * the hosted store. */
export function eventPageOf(event: PublicEvent, { storeUrl }: { storeUrl: string }): EventPage {
  return {
    id: event.id,
    slug: event.slug,
    name: event.name,
    description: event.description,
    imageUrl: event.imageUrl,
    location: { name: event.location.name, address: event.location.address },
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    timezone: event.timezone,
    ticketNames: event.ticketClasses.map(({ productVariationId, name, note }) => ({
      id: productVariationId,
      name,
      note,
    })),
    storeUrl,
  };
}

// --- Words -------------------------------------------------------------------

/** "Only N left", "Sold out", or nothing. The store decides which. */
export function seatsLabel(seats: PublicEventSeatAvailability): string | undefined {
  switch (seats.kind) {
    case 'available':
      return undefined;
    case 'low':
      return EVENT_COPY.onlyLeft(seats.remaining);
    case 'sold_out':
      return EVENT_COPY.soldOut;
  }
}

// Joined from parts: the spaces and commas ICU puts in a whole formatted date
// differ between Node and browsers, which would break hydration.
const partsIn = (at: Date, timeZone: string, options: Intl.DateTimeFormatOptions) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, ...options })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );

function timeLabel(at: Date, timeZone: string): string {
  const p = partsIn(at, timeZone, { hour: 'numeric', minute: '2-digit' });
  return `${p.hour}:${p.minute} ${p.dayPeriod}`;
}

/** `Friday, May 7 at 11:59 PM PDT`, on the venue's clock. */
export function instantLabel(iso: string, timeZone: string): string {
  const at = new Date(iso);
  const p = partsIn(at, timeZone, { weekday: 'long', month: 'long', day: 'numeric' });
  const { timeZoneName } = partsIn(at, timeZone, { hour: 'numeric', timeZoneName: 'short' });
  return `${p.weekday}, ${p.month} ${p.day} at ${timeLabel(at, timeZone)} ${timeZoneName}`;
}

/** `Sun, May 16, 2027 · 11:00 AM`, on the venue's clock, with ` – 2:00 PM` when
 * the event states an end. */
export function whenLabel(event: {
  startsAt: string;
  endsAt?: string | null;
  timezone: string;
}): string {
  const start = new Date(event.startsAt);
  const p = partsIn(start, event.timezone, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const end = event.endsAt ? ` – ${timeLabel(new Date(event.endsAt), event.timezone)}` : '';
  return `${p.weekday}, ${p.month} ${p.day}, ${p.year} · ${timeLabel(start, event.timezone)}${end}`;
}

/** The paragraphs of an event's plain-text description. */
export const storyParagraphs = (description: string | null): string[] =>
  (description ?? '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

// --- Decisions ---------------------------------------------------------------

/** `2027-05-16`, on the venue's calendar. */
function dayIn(at: Date, timeZone: string): string {
  const p = partsIn(at, timeZone, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return `${p.year}-${p.month}-${p.day}`;
}

/** Over at its stated end; with no stated end, once its day is over there. */
export function isPast(
  event: Pick<EventPage, 'startsAt' | 'endsAt' | 'timezone'>,
  now: Date,
): boolean {
  if (event.endsAt) return now.getTime() >= Date.parse(event.endsAt);
  return dayIn(now, event.timezone) > dayIn(new Date(event.startsAt), event.timezone);
}

/** One ticket class is chosen for the shopper; several are theirs to choose. */
export const startingQuantities = (ids: readonly string[]): TicketQuantities =>
  ids.length === 1 ? { [ids[0]]: 1 } : {};

/** The most tickets of a class to choose, or null for no limit: while the store
 * says `available` it states none, and the cart refuses what does not fit. */
const limitOf = (ticket: LiveTicketClass): number | null =>
  ticket.seatAvailability.kind === 'available' ? null : ticket.maxPurchasableQuantity;

function quantityOf(ticket: LiveTicketClass, quantities: TicketQuantities): number {
  const quantity = quantities[ticket.productVariationId] ?? 0;
  const limit = limitOf(ticket);
  return limit === null ? quantity : Math.min(quantity, limit);
}

/** The shopper's choice after a live read. The first one starts it (`chosen` is
 * null); a later one lowers what no longer fits and drops what is gone, so an
 * old number cannot come back when seats do. */
export function settledQuantities(
  { ticketClasses }: Pick<LiveEvent, 'ticketClasses'>,
  chosen: TicketQuantities | null,
): TicketQuantities {
  const quantities =
    chosen ?? startingQuantities(ticketClasses.map(({ productVariationId }) => productVariationId));
  return Object.fromEntries(
    ticketClasses.map((ticket) => [ticket.productVariationId, quantityOf(ticket, quantities)]),
  );
}

/** A ticket class with its price and no more: what a row says off sale. */
const priceRow = (ticket: LiveTicketClass): TicketRow => ({
  id: ticket.productVariationId,
  name: ticket.name,
  price: EVENT_COPY.perTicket(formatUsdCents(ticket.price)),
  ...(ticket.seatsPerUnit > 1 ? { admits: EVENT_COPY.admits(ticket.seatsPerUnit) } : {}),
  ...(ticket.note ? { note: ticket.note } : {}),
});

function saleRow(ticket: LiveTicketClass, quantities: TicketQuantities): TicketRow {
  const row: TicketRow = { ...priceRow(ticket), seats: seatsLabel(ticket.seatAvailability) };
  if (ticket.seatAvailability.kind === 'sold_out') return row;
  const quantity = quantityOf(ticket, quantities);
  const limit = limitOf(ticket);
  return {
    ...row,
    stepper: {
      quantity,
      canAdd: limit === null || quantity < limit,
      canRemove: quantity > 0,
      addLabel: EVENT_COPY.addOne(ticket.name),
      removeLabel: EVENT_COPY.removeOne(ticket.name),
    },
  };
}

/** The add button and what stops it. Classes share the event's seats, so
 * choices that each fit can together ask for more than the store says are left.
 * The cart has the last word either way. */
function buttonFor(
  read: Extract<TicketRead, { kind: 'ready' }>,
  quantities: TicketQuantities,
): Pick<EventView, 'button' | 'problem'> {
  const chosen = read.ticketClasses
    .filter((ticket) => ticket.seatAvailability.kind !== 'sold_out')
    .map((ticketClass) => ({ ticketClass, quantity: quantityOf(ticketClass, quantities) }))
    .filter(({ quantity }) => quantity > 0);
  const disabled = { label: EVENT_COPY.chooseTickets, enabled: false, chosen: [] };
  if (chosen.length === 0) return { button: disabled };

  const sumOf = (each: (ticket: LiveTicketClass) => number) =>
    chosen.reduce((sum, { ticketClass, quantity }) => sum + quantity * each(ticketClass), 0);
  const { seatAvailability } = read;
  if (
    seatAvailability.kind === 'low' &&
    sumOf((ticket) => ticket.seatsPerUnit) > seatAvailability.remaining
  )
    return { button: disabled, problem: EVENT_COPY.notEnoughSeats };

  const total = formatUsdCents(sumOf((ticket) => ticket.price));
  return { button: { label: EVENT_COPY.addToCart(total), enabled: true, chosen } };
}

/** An `EventView` but for when and where, which every state shows alike. */
type TicketView = Omit<EventView, 'when' | 'where'>;

const noticeOnly = (notice: EventNotice): TicketView => ({ rows: null, pending: false, notice });

/** What the page shows. `now` is null where there is no clock to trust: a page
 * built ahead of time, and the browser's first render of it. */
export function eventView(
  event: EventPage,
  read: TicketRead,
  quantities: TicketQuantities,
  now: Date | null,
): EventView {
  const held = read.kind === 'ready' ? read : event;
  return {
    when: whenLabel(held),
    where: { name: held.location.name, address: held.location.address },
    ...(now && isPast(held, now)
      ? noticeOnly({ title: EVENT_COPY.past })
      : ticketView(event, read, quantities)),
  };
}

function ticketView(event: EventPage, read: TicketRead, quantities: TicketQuantities): TicketView {
  switch (read.kind) {
    case 'loading':
      return {
        rows: event.ticketNames.map(({ id, name, note }) => ({
          id,
          name,
          ...(note ? { note } : {}),
        })),
        pending: true,
        shipping: EVENT_COPY.noShipping,
      };
    case 'failed':
      return noticeOnly({
        title: EVENT_COPY.ticketsNotLoaded,
        body: EVENT_COPY.checkConnection,
        action: { kind: 'retry', label: EVENT_COPY.tryAgain },
      });
    case 'not-found':
      return noticeOnly({ title: EVENT_COPY.closedTitle, body: EVENT_COPY.closedBody });
    case 'ready':
      return readyView(event, read, quantities);
  }
}

function readyView(
  event: EventPage,
  read: Extract<TicketRead, { kind: 'ready' }>,
  quantities: TicketQuantities,
): TicketView {
  const { salesWindow, ticketClasses, timezone } = read;
  const label = (iso: string) => instantLabel(iso, timezone);
  const offSale = (notice: EventNotice): TicketView => ({
    rows: ticketClasses.map(priceRow),
    pending: false,
    notice,
  });

  if (salesWindow.kind === 'not_yet_open')
    return offSale({ title: EVENT_COPY.notOpenTitle(label(salesWindow.opensAt)) });

  if (salesWindow.kind === 'closed')
    return offSale({
      title: EVENT_COPY.closedTitle,
      body: `${EVENT_COPY.closedOn(label(salesWindow.closedAt))} ${EVENT_COPY.closedBody}`,
    });

  if (read.membersOnly)
    return offSale({
      title: EVENT_COPY.membersTitle,
      body: EVENT_COPY.membersBody,
      action: { kind: 'link', label: EVENT_COPY.membersAction, href: event.storeUrl },
    });

  if (
    read.seatAvailability.kind === 'sold_out' ||
    ticketClasses.every((ticket) => ticket.seatAvailability.kind === 'sold_out')
  )
    return {
      rows: ticketClasses.map((ticket) => ({ ...priceRow(ticket), seats: EVENT_COPY.soldOut })),
      pending: false,
      notice: { title: EVENT_COPY.soldOutTitle, body: EVENT_COPY.soldOutBody },
    };

  return {
    rows: ticketClasses.map((ticket) => saleRow(ticket, quantities)),
    pending: false,
    ...buttonFor(read, quantities),
    hint: EVENT_COPY.salesClose(label(salesWindow.closesAt)),
    shipping: EVENT_COPY.noShipping,
  };
}
