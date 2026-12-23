import { describe, expect, it } from 'vitest';
import { cartRefusalOf } from './cart-refusal';
import { normalizeStorefrontCartResponse } from './storefront-api-schemas';

const EVENT = {
  id: 'evt-1',
  startsAt: '2027-05-16T18:00:00.000Z',
  timezone: 'America/Los_Angeles',
  ticketClassName: 'General',
};

const lineWith = (event: unknown) =>
  normalizeStorefrontCartResponse({
    id: 'd',
    items: [{ id: 'i', name: 'Brunch', storedName: 'Brunch — General', quantity: 1, event }],
  }).lines[0];

describe('a ticket line read from the store', () => {
  it('carries its event and is titled with it', () => {
    expect(lineWith(EVENT)).toMatchObject({ title: 'Brunch', event: EVENT });
  });

  it('keeps the line, uncaptioned, when the event cannot be shown', () => {
    const unusable = [
      { ...EVENT, timezone: 'Mars/Olympus' },
      { ...EVENT, startsAt: 'soon' },
      { ...EVENT, ticketClassName: '' },
      null,
    ];
    for (const event of unusable) {
      const line = lineWith(event);
      expect(line).not.toHaveProperty('event');
      expect(line.title).toBe('Brunch — General');
    }
  });
});

describe('a ticket refusal', () => {
  const refusal = (data: object) => cartRefusalOf(400, { message: 'm', data });

  it('is typed by its reason, with the lines the store names', () => {
    expect(refusal({ reason: 'ticket_sold_out' })).toEqual({
      reason: 'ticket_sold_out',
      itemIds: [],
    });
    expect(
      refusal({
        reason: 'ticket_not_enough_seats',
        seatAvailability: { kind: 'low', remaining: 2 },
        itemIds: ['a', 7, 'b'],
      }),
    ).toEqual({ reason: 'ticket_not_enough_seats', itemIds: ['a', 'b'] });
  });

  it('is not guessed for a ticket reason the kit does not know', () => {
    expect(refusal({ reason: 'ticket_eaten' })).toEqual({
      reason: 'unrecognized',
      platformReason: 'ticket_eaten',
    });
  });
});
