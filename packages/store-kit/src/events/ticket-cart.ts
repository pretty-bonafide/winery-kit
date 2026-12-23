// Functional core: an event ticket in the cart. What a chosen ticket adds, and
// what the cart says about it.
import type { AddToCartInput, CartTicketCopy } from '../cart/cart-types.js';
import { EVENT_COPY } from './event-copy.js';
import { type ChosenTicket, type EventPage, whenLabel } from './event-view.js';
import type { LiveEvent } from './schemas.js';

/** The cart add for one chosen ticket class (`eventView`'s `button.chosen`),
 * dated by the live read it was chosen from. */
export function ticketAddInput(
  event: Pick<EventPage, 'id' | 'slug' | 'name' | 'imageUrl'>,
  { startsAt, timezone }: Pick<LiveEvent, 'startsAt' | 'timezone'>,
  { ticketClass, quantity }: ChosenTicket,
): AddToCartInput {
  return {
    productId: event.slug,
    purchaseOptionId: ticketClass.productVariationId,
    variantId: ticketClass.productVariationId,
    quantity,
    event: {
      id: event.id,
      startsAt,
      timezone,
      ticketClassName: ticketClass.name,
    },
    display: {
      title: event.name,
      unitPrice: ticketClass.price,
      ...(event.imageUrl ? { imageUrl: event.imageUrl } : {}),
    },
  };
}

/** The cart's words for tickets: pass it to `CartSidebar` as `ticketCopy`. */
export const ticketCartCopy: CartTicketCopy = {
  caption: (event) => `${event.ticketClassName} · ${whenLabel(event)}`,
  refusal(reason) {
    switch (reason) {
      case 'ticket_sales_not_open':
        return EVENT_COPY.notOnSaleYet;
      case 'ticket_sales_closed':
      case 'ticket_not_listed':
        return EVENT_COPY.closedTitle;
      case 'ticket_sold_out':
        return EVENT_COPY.soldOut;
      case 'ticket_not_enough_seats':
        return EVENT_COPY.notEnoughSeats;
    }
  },
};
