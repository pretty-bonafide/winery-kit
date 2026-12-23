import { afterEach, describe, expect, it, vi } from 'vitest';
import FIXTURE from './__fixtures__/event.json';
import {
  type EventPage,
  eventPageOf,
  eventView,
  instantLabel,
  isPast,
  settledQuantities,
  startingQuantities,
  storyParagraphs,
  type TicketQuantities,
  type TicketRead,
  whenLabel,
} from './event-view.js';
import {
  eventSchema,
  type LiveEvent,
  type PublicEvent,
  type PublicEventSeatAvailability,
  type PublicEventTicketClass,
} from './schemas.js';

const STORE_URL = 'https://store.example/products/bubbles-and-brunch';
const NOW = new Date('2027-03-01T18:00:00Z');

const EVENT: PublicEvent = eventSchema.parse(FIXTURE);
const [GENERAL] = EVENT.ticketClasses;
const PAGE = eventPageOf(EVENT, { storeUrl: STORE_URL });

const TABLE_FOR_FOUR: PublicEventTicketClass = {
  ...GENERAL,
  productVariationId: 'var-table-4',
  name: 'Table for four',
  note: 'One table by the pool, seated together.',
  position: 1,
  price: 48000,
  seatsPerUnit: 4,
};
const TABLE_FOR_EIGHT: PublicEventTicketClass = {
  ...GENERAL,
  productVariationId: 'var-table-8',
  name: 'Table for eight',
  note: null,
  position: 2,
  price: 92000,
  seatsPerUnit: 8,
};

const ready = (changes: Partial<PublicEvent> = {}): TicketRead => ({
  kind: 'ready',
  ...EVENT,
  ...changes,
});

/** The event with `seats` left, as the store answers it: a class of which none
 * fits is `sold_out`; above ten seats every other class is `available` and it
 * says no more; at ten or fewer, each class counts how many of it fit. */
const withSeats = (seats: number, classes = [GENERAL]): TicketRead => {
  const availability = (units: number): PublicEventSeatAvailability => {
    if (units === 0) return { kind: 'sold_out' };
    return seats > 10 ? { kind: 'available' } : { kind: 'low', remaining: units };
  };
  return ready({
    seatAvailability: availability(seats),
    ticketClasses: classes.map((ticket) => {
      const units = Math.floor(seats / ticket.seatsPerUnit);
      return {
        ...ticket,
        seatAvailability: availability(units),
        maxPurchasableQuantity: seats > 10 && units > 0 ? 10 : units,
      };
    }),
  });
};
const THREE_CLASSES = [GENERAL, TABLE_FOR_FOUR, TABLE_FOR_EIGHT];

const NOT_OPEN = ready({
  salesWindow: { kind: 'not_yet_open', opensAt: '2027-02-01T18:00:00Z' },
});
const CLOSED = ready({ salesWindow: { kind: 'closed', closedAt: '2027-05-08T06:59:00Z' } });

describe('eventPageOf', () => {
  it('holds no price, seats or sales window, and survives being an island prop', () => {
    expect(JSON.parse(JSON.stringify(PAGE))).toEqual(PAGE);
    const text = JSON.stringify(PAGE);
    for (const live of ['12500', 'price', 'seatAvailability', 'salesWindow', 'maxPurchasable'])
      expect(text).not.toContain(live);
    expect(PAGE.ticketNames).toEqual([
      { id: 'var-general', name: 'General', note: 'This is a 21 and over event.' },
    ]);
  });
});

/** When and where, as every state shows them. */
const HELD = {
  when: 'Sun, May 16, 2027 · 11:00 AM',
  where: { name: 'Estate House', address: '100 Vineyard Road, Paso Robles, CA 93446' },
};

describe('eventView: the approved states', () => {
  it('on sale', () => {
    expect(eventView(PAGE, ready(), { 'var-general': 1 }, NOW)).toEqual({
      ...HELD,
      rows: [
        {
          id: 'var-general',
          name: 'General',
          price: '$125 per ticket',
          note: 'This is a 21 and over event.',
          stepper: {
            quantity: 1,
            canAdd: true,
            canRemove: true,
            addLabel: 'Add one General ticket',
            removeLabel: 'Remove one General ticket',
          },
        },
      ],
      pending: false,
      button: {
        label: 'Add to cart · $125',
        enabled: true,
        chosen: [{ ticketClass: GENERAL, quantity: 1 }],
      },
      hint: 'Online sales close Friday, May 7 at 11:59 PM PDT.',
      shipping:
        'Tickets are not shipped. They are listed on your order and in your confirmation email.',
    });
  });

  it('three ticket types with seven seats left: a count each, and "Sold out"', () => {
    const view = eventView(PAGE, withSeats(7, THREE_CLASSES), { 'var-general': 2 }, NOW);
    expect(view.rows?.map((row) => [row.name, row.price, row.admits, row.note, row.seats])).toEqual(
      [
        ['General', '$125 per ticket', undefined, 'This is a 21 and over event.', 'Only 7 left'],
        [
          'Table for four',
          '$480 per ticket',
          'Admits 4 guests',
          'One table by the pool, seated together.',
          'Only 1 left',
        ],
        ['Table for eight', '$920 per ticket', 'Admits 8 guests', undefined, 'Sold out'],
      ],
    );
    expect(view.rows?.map((row) => row.stepper?.quantity)).toEqual([2, 0, undefined]);
    expect(view.button?.label).toBe('Add to cart · $250');
  });

  it('three ticket types with fourteen seats left: no count, and the cart decides', () => {
    // Four tables take sixteen seats. The store does not say so here: the cart
    // refuses them.
    const view = eventView(PAGE, withSeats(14, THREE_CLASSES), { 'var-table-4': 4 }, NOW);
    expect(view.rows?.map((row) => row.seats)).toEqual([undefined, undefined, undefined]);
    expect(view.button).toMatchObject({ label: 'Add to cart · $1,920', enabled: true });
  });

  it('sold out', () => {
    const view = eventView(PAGE, withSeats(0), { 'var-general': 1 }, NOW);
    expect(view.notice).toEqual({
      title: 'This event is sold out',
      body: 'Every seat is taken. Check back in case seats are released.',
    });
    expect(view.rows).toEqual([
      {
        id: 'var-general',
        name: 'General',
        price: '$125 per ticket',
        note: 'This is a 21 and over event.',
        seats: 'Sold out',
      },
    ]);
  });

  it('sold out when no class can be bought, though the event has seats', () => {
    const view = eventView(PAGE, withSeats(7, [TABLE_FOR_EIGHT]), {}, NOW);
    expect(view.notice?.title).toBe('This event is sold out');
  });

  it('not open yet', () => {
    const view = eventView(PAGE, NOT_OPEN, {}, new Date('2027-01-15T18:00:00Z'));
    expect(view.notice).toEqual({
      title: 'Tickets go on sale Monday, February 1 at 10:00 AM PST',
    });
    expect(view.rows?.[0].price).toBe('$125 per ticket');
  });

  it('sales ended', () => {
    const view = eventView(PAGE, CLOSED, {}, NOW);
    expect(view.notice).toEqual({
      title: 'Online ticket sales have closed',
      body: 'Closed Friday, May 7 at 11:59 PM PDT. For questions about attending, contact the winery.',
    });
    expect(view.rows?.[0].price).toBe('$125 per ticket');
  });

  it('members only: the sign-in link, from the live answer', () => {
    const view = eventView(PAGE, ready({ membersOnly: true }), { 'var-general': 1 }, NOW);
    expect(view.notice).toEqual({
      title: 'This event is for club members',
      body: 'Tickets are open to club members. Sign in with your member account to buy them.',
      action: { kind: 'link', label: 'Sign in at our store', href: STORE_URL },
    });
    expect(view.rows).toHaveLength(1);
  });

  it.each([
    ['loading', { kind: 'loading' }],
    ['failed', { kind: 'failed' }],
    ['not found', { kind: 'not-found' }],
    ['ready', ready()],
  ] as [string, TicketRead][])('past, whatever the live read says (%s)', (_, read) => {
    expect(eventView(PAGE, read, {}, new Date('2027-05-18T18:00:00Z'))).toEqual({
      ...HELD,
      rows: null,
      pending: false,
      notice: { title: 'This event has passed.' },
    });
  });

  it('loading: the names the page was built with', () => {
    expect(eventView(PAGE, { kind: 'loading' }, {}, null)).toEqual({
      ...HELD,
      rows: [{ id: 'var-general', name: 'General', note: 'This is a 21 and over event.' }],
      pending: true,
      shipping:
        'Tickets are not shipped. They are listed on your order and in your confirmation email.',
    });
  });

  it('did not load', () => {
    expect(eventView(PAGE, { kind: 'failed' }, {}, NOW)).toEqual({
      ...HELD,
      rows: null,
      pending: false,
      notice: {
        title: 'Tickets didn’t load',
        body: 'Check your connection, then try again.',
        action: { kind: 'retry', label: 'Try again' },
      },
    });
  });

  it('no longer answered (404): closed, with no tickets', () => {
    expect(eventView(PAGE, { kind: 'not-found' }, {}, NOW)).toEqual({
      ...HELD,
      rows: null,
      pending: false,
      notice: {
        title: 'Online ticket sales have closed',
        body: 'For questions about attending, contact the winery.',
      },
    });
  });

  it('offers no quantity and no button in any state that does not sell', () => {
    const reads: TicketRead[] = [
      { kind: 'loading' },
      { kind: 'failed' },
      { kind: 'not-found' },
      NOT_OPEN,
      CLOSED,
      withSeats(0),
      ready({ membersOnly: true }),
    ];
    for (const read of reads) {
      const view = eventView(PAGE, read, { 'var-general': 1 }, NOW);
      expect(view.button).toBeUndefined();
      expect((view.rows ?? []).filter((row) => row.stepper)).toEqual([]);
    }
  });
});

describe('eventView: an event moved after its page was built', () => {
  // Built for May 16 at the estate; now May 23 at noon, somewhere else.
  const MOVED = ready({
    startsAt: '2027-05-23T19:00:00Z',
    endsAt: '2027-05-23T22:00:00Z',
    location: { id: 'loc-barn', name: 'The Barn', address: null },
    salesWindow: { kind: 'open', closesAt: '2027-05-22T06:59:00Z' },
  });
  const viewAt = (read: TicketRead, now: string) =>
    eventView(PAGE, read, { 'var-general': 1 }, new Date(now));
  const NEW_WHEN = 'Sun, May 23, 2027 · 12:00 PM – 3:00 PM';

  it('says where and when it was built with until the live read answers, or if it fails', () => {
    for (const kind of ['loading', 'failed', 'not-found'] as const) {
      const view = viewAt({ kind }, '2027-05-10T18:00:00Z');
      expect(view).toMatchObject(HELD);
      expect(viewAt({ kind }, '2027-05-18T18:00:00Z').notice?.title).toBe('This event has passed.');
    }
  });

  it('sells under the new date and place, before the old date and after it', () => {
    for (const now of ['2027-05-10T18:00:00Z', '2027-05-18T18:00:00Z']) {
      const view = viewAt(MOVED, now);
      expect(view.when).toBe(NEW_WHEN);
      expect(view.where).toEqual({ name: 'The Barn', address: null });
      expect(view.button?.enabled).toBe(true);
      expect(view.hint).toBe('Online sales close Friday, May 21 at 11:59 PM PDT.');
    }
  });

  it('has passed once the new date is over', () => {
    const view = viewAt(MOVED, '2027-05-23T22:00:00Z');
    expect(view).toMatchObject({ when: NEW_WHEN, rows: null });
    expect(view.notice).toEqual({ title: 'This event has passed.' });
  });

  it('has passed at once when it was moved earlier', () => {
    const earlier = ready({ startsAt: '2027-05-09T18:00:00Z' });
    expect(viewAt(earlier, '2027-05-10T18:00:00Z').notice?.title).toBe('This event has passed.');
  });

  it("has passed once its day is over in the new venue's zone", () => {
    const newYork = ready({ timezone: 'America/New_York' });
    expect(viewAt(newYork, '2027-05-17T03:59:59Z').button?.enabled).toBe(true);
    expect(viewAt(newYork, '2027-05-17T04:00:00Z').notice?.title).toBe('This event has passed.');
  });

  it("names every time in the new venue's zone", () => {
    const view = viewAt(ready({ timezone: 'America/New_York' }), '2027-05-10T18:00:00Z');
    expect(view.when).toBe('Sun, May 16, 2027 · 2:00 PM');
    expect(view.hint).toBe('Online sales close Saturday, May 8 at 2:59 AM EDT.');
  });
});

describe('eventView: seats and quantities', () => {
  it.each([
    [11, undefined],
    [10, 'Only 10 left'],
    [1, 'Only 1 left'],
    [0, 'Sold out'],
  ])('with %i left says %s', (remaining, label) => {
    expect(eventView(PAGE, withSeats(remaining), {}, NOW).rows?.[0].seats).toBe(label);
  });

  it('sells out a table larger than the seats left, though more than ten are', () => {
    const rows = eventView(
      PAGE,
      withSeats(11, [GENERAL, { ...TABLE_FOR_EIGHT, name: 'Table for twelve', seatsPerUnit: 12 }]),
      {},
      NOW,
    ).rows;
    expect(rows?.map(({ seats }) => seats)).toEqual([undefined, 'Sold out']);
    expect(rows?.[1].stepper).toBeUndefined();
  });

  it('names no seat count above ten in any state', () => {
    const reads = [
      ...Array.from({ length: 41 }, (_, seats) => withSeats(seats, THREE_CLASSES)),
      NOT_OPEN,
      CLOSED,
      ready({ membersOnly: true }),
    ];
    for (const read of reads) {
      const text = JSON.stringify(eventView(PAGE, read, {}, NOW));
      for (const [, left] of text.matchAll(/(\d+) (?:seats? )?left/g))
        expect(Number(left)).toBeLessThanOrEqual(10);
    }
  });

  it('refuses an answer that names more than ten', () => {
    const low = { kind: 'low', remaining: 11 };
    expect(eventSchema.safeParse({ ...FIXTURE, seatAvailability: low }).success).toBe(false);
    const [ticket] = FIXTURE.ticketClasses;
    for (const wrong of [{ seatAvailability: low }, { maxPurchasableQuantity: 11 }])
      expect(
        eventSchema.safeParse({ ...FIXTURE, ticketClasses: [{ ...ticket, ...wrong }] }).success,
      ).toBe(false);
  });

  it('sets no limit while a class is available', () => {
    const view = eventView(PAGE, ready(), { 'var-general': 24 }, NOW);
    expect(view.rows?.[0].stepper).toMatchObject({ quantity: 24, canAdd: true });
    expect(view.button).toMatchObject({ label: 'Add to cart · $3,000', enabled: true });
  });

  it('stops at maxPurchasableQuantity when few are left, and adds no more than that', () => {
    const at = (quantity: number) =>
      eventView(PAGE, withSeats(3), { 'var-general': quantity }, NOW);
    expect(at(2).rows?.[0].stepper).toMatchObject({ quantity: 2, canAdd: true });
    expect(at(3).rows?.[0].stepper).toMatchObject({ quantity: 3, canAdd: false });
    // Chosen before a newer read said three.
    expect(at(8).rows?.[0].stepper).toMatchObject({ quantity: 3, canAdd: false });
    expect(at(8).button?.chosen).toEqual([expect.objectContaining({ quantity: 3 })]);
    expect(at(8).button?.label).toBe('Add to cart · $375');
  });

  it('asks for a choice before it adds', () => {
    const view = eventView(PAGE, withSeats(14, THREE_CLASSES), {}, NOW);
    expect(view.button).toEqual({ label: 'Choose tickets', enabled: false, chosen: [] });
    expect(view.rows?.[0].stepper?.canRemove).toBe(false);
  });

  it('never adds a sold-out class chosen earlier', () => {
    const view = eventView(PAGE, withSeats(7, THREE_CLASSES), { 'var-table-8': 1 }, NOW);
    expect(view.button?.enabled).toBe(false);
  });

  it('refuses choices that together take more seats than the store says are left', () => {
    const read = withSeats(9, [GENERAL, TABLE_FOR_FOUR]);
    const fits = eventView(PAGE, read, { 'var-general': 1, 'var-table-4': 2 }, NOW);
    expect(fits.button?.label).toBe('Add to cart · $1,085');
    expect(fits.problem).toBeUndefined();
    const over = eventView(PAGE, read, { 'var-general': 2, 'var-table-4': 2 }, NOW);
    expect(over.problem).toBe('Not enough seats left. Lower a quantity to continue.');
    expect(over.button).toEqual({ label: 'Choose tickets', enabled: false, chosen: [] });
  });

  it('shows cents only when there are some', () => {
    const read = ready({ ticketClasses: [{ ...GENERAL, price: 6250 }] });
    const view = eventView(PAGE, read, { 'var-general': 1 }, NOW);
    expect(view.rows?.[0].price).toBe('$62.50 per ticket');
    expect(view.button?.label).toBe('Add to cart · $62.50');
  });

  it('keeps a lowered choice low when seats come back', () => {
    const settle = (seats: number, classes: typeof THREE_CLASSES, chosen: TicketQuantities) =>
      settledQuantities(withSeats(seats, classes) as LiveEvent, chosen);
    const fewer = settle(3, [GENERAL], { 'var-general': 8, 'var-table-4': 1 });
    expect(fewer).toEqual({ 'var-general': 3 });
    expect(settle(40, [GENERAL, TABLE_FOR_FOUR], fewer)).toEqual({
      'var-general': 3,
      'var-table-4': 0,
    });
    expect(settle(0, [GENERAL], fewer)).toEqual({ 'var-general': 0 });
  });

  it('starts from the first live answer', () => {
    const start = (classes: typeof THREE_CLASSES) =>
      settledQuantities(withSeats(40, classes) as LiveEvent, null);
    expect(start([GENERAL])).toEqual({ 'var-general': 1 });
    expect(start([GENERAL, TABLE_FOR_FOUR])).toEqual({ 'var-general': 0, 'var-table-4': 0 });
    expect(settledQuantities(withSeats(0) as LiveEvent, null)).toEqual({ 'var-general': 0 });
  });

  it('chooses one ticket for the shopper only when there is one class', () => {
    expect(startingQuantities(['a'])).toEqual({ a: 1 });
    expect(startingQuantities(['a', 'b'])).toEqual({});
  });
});

describe('times, on the venue clock', () => {
  afterEach(() => vi.unstubAllEnvs());

  const at = (startsAt: string, endsAt: string | null, timezone = 'America/Los_Angeles') =>
    ({ ...PAGE, startsAt, endsAt, timezone }) satisfies EventPage;

  it('shows the start, and the end when there is one', () => {
    expect(whenLabel(PAGE)).toBe('Sun, May 16, 2027 · 11:00 AM');
    expect(whenLabel(at('2027-05-16T18:00:00Z', '2027-05-16T21:00:00Z'))).toBe(
      'Sun, May 16, 2027 · 11:00 AM – 2:00 PM',
    );
  });

  it('ends on the clock the venue is on after daylight saving starts or stops', () => {
    // Five hours from 11 PM on the night clocks go forward; four when they go back.
    const spring = at('2027-03-14T07:00:00Z', '2027-03-14T12:00:00Z');
    expect(whenLabel(spring)).toBe('Sat, Mar 13, 2027 · 11:00 PM – 5:00 AM');
    expect(isPast(spring, new Date('2027-03-14T11:59:59Z'))).toBe(false);
    expect(isPast(spring, new Date('2027-03-14T12:00:00Z'))).toBe(true);
    const fall = at('2027-11-07T06:00:00Z', '2027-11-07T10:00:00Z');
    expect(whenLabel(fall)).toBe('Sat, Nov 6, 2027 · 11:00 PM – 2:00 AM');
    expect(isPast(fall, new Date('2027-11-07T09:59:59Z'))).toBe(false);
    expect(isPast(fall, new Date('2027-11-07T10:00:00Z'))).toBe(true);
  });

  it('with no stated end, is past once the venue day is over', () => {
    expect(isPast(PAGE, new Date('2027-05-17T06:59:59Z'))).toBe(false);
    expect(isPast(PAGE, new Date('2027-05-17T07:00:00Z'))).toBe(true);
    // The day clocks go forward is 23 hours long, and the day they go back 25.
    const spring = at('2027-03-14T19:00:00Z', null);
    expect(isPast(spring, new Date('2027-03-15T06:59:59Z'))).toBe(false);
    expect(isPast(spring, new Date('2027-03-15T07:00:00Z'))).toBe(true);
    const fall = at('2027-11-07T19:00:00Z', null);
    expect(isPast(fall, new Date('2027-11-08T07:59:59Z'))).toBe(false);
    expect(isPast(fall, new Date('2027-11-08T08:00:00Z'))).toBe(true);
    // A venue a day ahead of UTC.
    const auckland = at('2027-05-15T23:00:00Z', null, 'Pacific/Auckland');
    expect(whenLabel(auckland)).toBe('Sun, May 16, 2027 · 11:00 AM');
    expect(isPast(auckland, new Date('2027-05-16T11:59:59Z'))).toBe(false);
    expect(isPast(auckland, new Date('2027-05-16T12:00:00Z'))).toBe(true);
  });

  it('names a closing time by the clock in force at that moment', () => {
    const zone = 'America/Los_Angeles';
    expect(instantLabel('2027-03-14T09:59:00Z', zone)).toBe('Sunday, March 14 at 1:59 AM PST');
    expect(instantLabel('2027-03-14T10:00:00Z', zone)).toBe('Sunday, March 14 at 3:00 AM PDT');
    expect(instantLabel('2027-11-07T08:30:00Z', zone)).toBe('Sunday, November 7 at 1:30 AM PDT');
    expect(instantLabel('2027-11-07T09:30:00Z', zone)).toBe('Sunday, November 7 at 1:30 AM PST');
    expect(instantLabel('2027-05-08T04:00:00Z', 'America/New_York')).toBe(
      'Saturday, May 8 at 12:00 AM EDT',
    );
  });

  it.each([
    ['Pacific/Auckland', -720],
    ['America/Los_Angeles', 420],
    ['UTC', 0],
  ])('says the same in a browser in %s', (zone, offset) => {
    vi.stubEnv('TZ', zone);
    expect(new Date('2027-05-16T18:00:00Z').getTimezoneOffset()).toBe(offset);
    expect(whenLabel(PAGE)).toBe('Sun, May 16, 2027 · 11:00 AM');
    expect(isPast(PAGE, new Date('2027-05-17T06:59:59Z'))).toBe(false);
    expect(isPast(PAGE, new Date('2027-05-17T07:00:00Z'))).toBe(true);
    expect(eventView(PAGE, ready(), {}, NOW).hint).toBe(
      'Online sales close Friday, May 7 at 11:59 PM PDT.',
    );
  });
});

describe('storyParagraphs', () => {
  it('splits on blank lines and drops empty ones', () => {
    expect(storyParagraphs(EVENT.description)).toEqual([
      'Late-morning bubbles meet an indulgent brunch.',
      'Spend the afternoon poolside.',
    ]);
    expect(storyParagraphs(null)).toEqual([]);
  });
});
