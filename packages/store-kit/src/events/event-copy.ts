/** Every sentence an event page or a ticket in the cart says. The owner
 * approved these words (WINE-7895): change one only with their approval. */
export const EVENT_COPY = {
  when: 'When',
  where: 'Where',
  tickets: 'Tickets',
  soldOut: 'Sold out',
  onlyLeft: (left: number) => `Only ${left} left`,
  perTicket: (price: string) => `${price} per ticket`,
  admits: (guests: number) => `Admits ${guests} guests`,
  addOne: (name: string) => `Add one ${name} ticket`,
  removeOne: (name: string) => `Remove one ${name} ticket`,
  chooseTickets: 'Choose tickets',
  addToCart: (total: string) => `Add to cart · ${total}`,
  salesClose: (when: string) => `Online sales close ${when}.`,
  noShipping:
    'Tickets are not shipped. They are listed on your order and in your confirmation email.',
  notEnoughSeats: 'Not enough seats left. Lower a quantity to continue.',
  soldOutTitle: 'This event is sold out',
  soldOutBody: 'Every seat is taken. Check back in case seats are released.',
  notOpenTitle: (when: string) => `Tickets go on sale ${when}`,
  closedTitle: 'Online ticket sales have closed',
  closedOn: (when: string) => `Closed ${when}.`,
  closedBody: 'For questions about attending, contact the winery.',
  membersTitle: 'This event is for club members',
  membersBody: 'Tickets are open to club members. Sign in with your member account to buy them.',
  membersAction: 'Sign in at our store',
  past: 'This event has passed.',
  ticketsNotLoaded: 'Tickets didn’t load',
  checkConnection: 'Check your connection, then try again.',
  tryAgain: 'Try again',
  loading: 'Loading price and availability',
  /** A ticket the cart refused because sales are not open. The hosted store's own
   * words for that refusal, approved for the kit on 2026-12-23: wine-turbo,
   * apps/customer-site/src/components/flows-v2/events/event-copy.ts,
   * `refusedSalesNotOpenTitle`. */
  notOnSaleYet: "Tickets aren't on sale yet",
} as const;
