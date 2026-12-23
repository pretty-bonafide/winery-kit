import { type EventTicketsClasses, EventTicketsView } from './event-tickets-view.js';
import { type UseEventTicketsOptions, useEventTickets } from './use-event-tickets.js';

export interface EventTicketsProps extends UseEventTicketsOptions {
  classes?: EventTicketsClasses;
}

/** The ticket panel of an event page. It needs `CartRuntime` on the page, and
 * `CartSidebar` with `ticketCopy={ticketCartCopy}` to show what was added. */
export function EventTickets({ classes, ...options }: EventTicketsProps) {
  const { view, cartReady, setQuantity, addToCart, retry } = useEventTickets(options);
  return (
    <EventTicketsView
      view={view}
      classes={classes}
      addDisabled={!cartReady}
      onQuantityChange={setQuantity}
      onAdd={addToCart}
      onRetry={retry}
    />
  );
}
