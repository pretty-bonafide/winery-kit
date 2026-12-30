// Imperative shell of the ticket panel: the clock, the live read, the shopper's
// quantities and the cart add. What to show for them is `eventView`.
import { productAddedToCartEvent, track } from '@bonafide/store-kit/analytics';
import { type CartErrorPayload, cartStore } from '@bonafide/store-kit/cart';
import {
  type EventPage,
  type EventView,
  eventView,
  fetchTicketRead,
  settledQuantities,
  type TicketQuantities,
  type TicketRead,
  ticketAddInput,
} from '@bonafide/store-kit/events';
import type { StorefrontApiConfig } from '@bonafide/store-kit/storefront-api';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export interface UseEventTicketsOptions {
  event: EventPage;
  /** The public storefront API the browser reads the event from. */
  storefrontApi: StorefrontApiConfig;
}

export interface EventTicketsState {
  view: EventView;
  /** False until `CartRuntime` has set the page's cart up, and while a sign-out
   * runs: an add would fail. */
  cartReady: boolean;
  setQuantity: (ticketClassId: string, quantity: number) => void;
  /** Adds every chosen ticket and opens the cart. */
  addToCart: () => void;
  /** Reads the event again, after a read that failed. */
  retry: () => void;
}

/** What the panel holds, all of it for one event. */
interface Held {
  eventId: string;
  read: TicketRead;
  /** Null until the first live answer says what there is to choose. */
  chosen: TicketQuantities | null;
}

const LOADING: TicketRead = { kind: 'loading' };
const nothingHeld = (eventId: string): Held => ({ eventId, read: LOADING, chosen: null });

/** The refusals the cart now shows on this event's ticket lines. */
function refusalsOf(eventId: string): CartErrorPayload[] {
  const { cart, lineSync } = cartStore.getSnapshot();
  return (cart?.lines ?? []).flatMap((line) => {
    const error = line.event?.id === eventId ? lineSync[line.id]?.error : undefined;
    return error?.code === 'ticket_refused' ? [error] : [];
  });
}

export function useEventTickets({
  event,
  storefrontApi,
}: UseEventTicketsOptions): EventTicketsState {
  const { id } = event;
  const [lastHeld, setHeld] = useState(() => nothingHeld(id));
  // Given another event, nothing held for the last one counts from the first
  // render: its tickets must not be sold as this event's.
  const { read, chosen } = lastHeld.eventId === id ? lastHeld : nothingHeld(id);
  // Null until the browser has taken over the markup, so the page built ahead
  // of time and the first render agree.
  const [now, setNow] = useState<Date | null>(null);
  const cartReady = useSyncExternalStore(
    cartStore.subscribe,
    () => {
      const { isConfigured, isSigningOut } = cartStore.getSnapshot();
      return isConfigured && !isSigningOut;
    },
    () => false,
  );

  const { baseUrl, publishableKey } = storefrontApi;
  const latestRead = useRef(0);
  // What is on screen stays there until the answer.
  const load = useCallback(async () => {
    latestRead.current += 1;
    const thisRead = latestRead.current;
    setNow(new Date());
    const answer = await fetchTicketRead(id, { baseUrl, publishableKey });
    if (thisRead !== latestRead.current) return;
    setNow(new Date());
    setHeld((held) => ({
      eventId: id,
      read: answer,
      chosen: answer.kind === 'ready' ? settledQuantities(answer, held.chosen) : held.chosen,
    }));
  }, [id, baseUrl, publishableKey]);

  useEffect(() => {
    setHeld(nothingHeld(id));
    void load();

    // The store decides whether sales are open, so ask again whenever its last
    // answer may be old: the shopper comes back to the tab, or to a page the
    // browser kept whole, or the cart has just refused one of these tickets.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted) void load();
    };
    const seen = new WeakSet(refusalsOf(id));
    const onCart = () => {
      const fresh = refusalsOf(id).filter((refusal) => !seen.has(refusal));
      for (const refusal of fresh) seen.add(refusal);
      if (fresh.length > 0) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    const leaveCart = cartStore.subscribe(onCart);
    return () => {
      latestRead.current += 1;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
      leaveCart();
    };
  }, [id, load]);

  const view = eventView(event, read, chosen ?? {}, now);

  const addToCart = () => {
    if (read.kind !== 'ready') return;
    for (const ticket of view.button?.chosen ?? []) {
      const input = ticketAddInput(event, read, ticket);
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
      setHeld((held) =>
        held.eventId === id && held.chosen
          ? { ...held, chosen: { ...held.chosen, [ticketClassId]: quantity } }
          : held,
      ),
    addToCart,
    retry: () => {
      setHeld((held) => ({ ...held, read: LOADING }));
      void load();
    },
  };
}
