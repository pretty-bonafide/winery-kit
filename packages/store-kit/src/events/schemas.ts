import { z } from 'zod';

// Mirror `eventOutput` in wine-turbo's
// apps/customer-site/server/public-api/contract/schemas.ts (`GET /events` and
// `GET /events/{idOrSlug}`). The build-time catalog reader checks a whole answer
// (`eventSchema`), the browser's live read only what it uses (`liveEventSchema`).

/** No answer names a seat count above ten, so none can reach a shopper. */
const MOST_SEATS_NAMED = 10;
const seatCount = z.int().max(MOST_SEATS_NAMED);

export const eventSeatAvailabilitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('available') }),
  z.object({ kind: z.literal('low'), remaining: seatCount.min(1) }),
  z.object({ kind: z.literal('sold_out') }),
]);

const salesWindow = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('not_yet_open'), opensAt: z.iso.datetime() }),
  z.object({ kind: z.literal('open'), closesAt: z.iso.datetime() }),
  z.object({ kind: z.literal('closed'), closedAt: z.iso.datetime() }),
]);

const ticketClass = z.object({
  productVariationId: z.string().min(1),
  name: z.string(),
  note: z.string().nullable(),
  position: z.number(),
  price: z.int().min(0),
  seatsPerUnit: z.int().min(1),
  seatAvailability: eventSeatAvailabilitySchema,
  maxPurchasableQuantity: seatCount.min(0),
});

// A zone this runtime cannot format would throw while a page renders; refusing
// it here fails the build, or the live read, instead.
function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const eventSchema = z.object({
  id: z.string().min(1),
  productId: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().regex(/\S/),
  description: z.string().nullable(),
  imageUrl: z.string().nullable(),
  location: z.object({ id: z.string(), name: z.string(), address: z.string().nullable() }),
  localDate: z.iso.date(),
  localTime: z.string().regex(/^\d{2}:\d{2}$/),
  timezone: z.string().refine(isTimeZone, 'Unknown time zone'),
  durationMinutes: z.number().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
  membersOnly: z.boolean(),
  salesWindow,
  seatAvailability: eventSeatAvailabilitySchema,
  ticketClasses: z.array(ticketClass).min(1),
});

/** What an open page asks for again. A fault in any other field must not hide
 * the tickets from a shopper. */
export const liveEventSchema = eventSchema
  .pick({
    startsAt: true,
    endsAt: true,
    timezone: true,
    membersOnly: true,
    salesWindow: true,
    seatAvailability: true,
  })
  .extend({
    location: eventSchema.shape.location.pick({ name: true, address: true }),
    ticketClasses: z.array(ticketClass.omit({ position: true })).min(1),
  });

/** An event's date, place, price, seats and sales window, read in the browser. */
export type LiveEvent = z.infer<typeof liveEventSchema>;
export type LiveTicketClass = LiveEvent['ticketClasses'][number];

/** A published event as the public API answers it. */
export type PublicEvent = z.infer<typeof eventSchema>;
export type PublicEventTicketClass = PublicEvent['ticketClasses'][number];
/** Whether seats (or tickets of a class) are left; a count only at ten or fewer. */
export type PublicEventSeatAvailability = z.infer<typeof eventSeatAvailabilitySchema>;
export type PublicEventSalesWindow = PublicEvent['salesWindow'];
