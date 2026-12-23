// Imperative shell of the ticket panel: the clock, the live read, the shopper's
// quantities and the cart add. What to show for them is `eventView`.
import { productAddedToCartEvent, track } from '@bonafide/store-kit/analytics';
import { cartStore } from '@bonafide/store-kit/cart';
import {
  type EventPage,
  type EventView,
  eventView,
  fetchTicketRead,
  isPast,
  startingQuantities,
  type TicketQuantities,
  type TicketRead,
  ticketAddInput,
} from '@bonafide/store-kit/events';
import type { StorefrontApiConfig } from '@bonafide/store-kit/storefront-api';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export interface UseEventTicketsOptions {
  event: EventPage;
  /** The public storefront API the browser reads price, seats and sales from. */
  storefrontApi: StorefrontApiConfig;
}

export interface EventTicketsState {
  view: EventView;
  /** False until `CartRuntime` has set the page's cart up: an add would fail. */
  cartReady: boolean;
  setQuantity: (ticketClassId: string, quantity: number) => void;
  /** Adds every chosen ticket and opens the cart. */
  addToCart: () => void;
  /** Reads the event again. */
  retry: () => void;
}

const LOADING: TicketRead = { kind: 'loading' };

export function useEventTickets({
  event,
  storefrontApi,
}: UseEventTicketsOptions): EventTicketsState {
  const [read, setRead] = useState<TicketRead>(LOADING);
  // Null until the browser has taken over the markup, so the page built ahead
  // of time and the first render agree.
  const [now, setNow] = useState<Date | null>(null);
  const [chosen, setChosen] = useState<TicketQuantities>({});
  const cartReady = useSyncExternalStore(
    cartStore.subscribe,
    () => cartStore.getSnapshot().isConfigured,
    () => false,
  );

  const { id, startsAt, endsAt, timezone } = event;
  const { baseUrl, publishableKey } = storefrontApi;
  const latestRead = useRef(0);
  const load = useCallback(() => {
    latestRead.current += 1;
    const thisRead = latestRead.current;
    const startedAt = new Date();
    setNow(startedAt);
    if (isPast({ startsAt, endsAt, timezone }, startedAt)) return;
    setRead(LOADING);
    void fetchTicketRead(id, { baseUrl, publishableKey }).then((answer) => {
      if (thisRead !== latestRead.current) return;
      setNow(new Date());
      setRead(answer);
    });
  }, [id, startsAt, endsAt, timezone, baseUrl, publishableKey]);

  useEffect(() => {
    load();
    // Going back to a page the browser kept whole is a new view of it.
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted) load();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      latestRead.current += 1;
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [load]);

  const classIds =
    read.kind === 'ready' ? read.ticketClasses.map((ticket) => ticket.productVariationId) : [];
  const view = eventView(event, read, { ...startingQuantities(classIds), ...chosen }, now);

  const addToCart = () => {
    for (const ticket of view.button?.chosen ?? []) {
      const input = ticketAddInput(event, ticket);
      const added = productAddedToCartEvent(input);
      cartStore.addItem(input).then(
        () => {
          if (added) track(added);
        },
        // Only a page with no usable cart rejects here (it has signed out, and is
        // reloading). A ticket the store refuses is said on its line in the cart.
        (error) => console.error('[storefront] ticket add failed', error),
      );
    }
  };

  return {
    view,
    cartReady,
    setQuantity: (ticketClassId, quantity) =>
      setChosen((current) => ({ ...current, [ticketClassId]: quantity })),
    addToCart,
    retry: load,
  };
}
