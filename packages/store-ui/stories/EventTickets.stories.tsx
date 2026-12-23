// The event ticket panel, one story per state, with the kit's cart. The store is
// mocked: no network. `EVENT` has the shape `GET /events/{idOrSlug}` answers.
import type { CartAdapter } from '@bonafide/store-kit/cart';
import { CartRequestError, cartStore } from '@bonafide/store-kit/cart';
import { eventPageOf, type PublicEvent, ticketCartCopy } from '@bonafide/store-kit/events';
import { CartSidebar } from '@bonafide/store-kit/react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { EventTickets, type EventTicketsClasses } from '../src/events/index.js';
import { EXAMPLE_STYLES } from './example-looks.js';

const YEAR = new Date().getFullYear() + 1;
const GENERAL: PublicEvent['ticketClasses'][number] = {
  productVariationId: 'var-general',
  name: 'General',
  note: 'This is a 21 and over event.',
  position: 0,
  price: 12500,
  seatsPerUnit: 1,
  seatAvailability: { kind: 'available' },
  maxPurchasableQuantity: 10,
};
const TABLE_FOR_FOUR = {
  ...GENERAL,
  productVariationId: 'var-table-4',
  name: 'Table for four',
  note: 'One table by the pool, seated together.',
  price: 48000,
  seatsPerUnit: 4,
};
const TABLE_FOR_EIGHT = {
  ...GENERAL,
  productVariationId: 'var-table-8',
  name: 'Table for eight',
  note: null,
  price: 92000,
  seatsPerUnit: 8,
};
const EVENT: PublicEvent = {
  id: 'event-1',
  productId: 'product-1',
  slug: 'bubbles-and-brunch',
  name: 'Bubbles and Brunch',
  description: null,
  imageUrl: null,
  location: { id: 'l', name: 'Estate House', address: '100 Vineyard Road, Paso Robles, CA 93446' },
  localDate: `${YEAR}-05-16`,
  localTime: '11:00',
  timezone: 'America/Los_Angeles',
  durationMinutes: null,
  startsAt: `${YEAR}-05-16T18:00:00.000Z`,
  endsAt: null,
  membersOnly: false,
  salesWindow: { kind: 'open', closesAt: `${YEAR}-05-08T06:59:00.000Z` },
  seatAvailability: { kind: 'available' },
  ticketClasses: [GENERAL],
};

const classes: EventTicketsClasses = {
  root: 'sx-tickets',
  facts: 'sx-facts',
  factLabel: 'sx-eyebrow',
  heading: 'sx-eyebrow',
  notice: 'sx-notice',
  noticeAction: 'sx-button',
  rows: 'sx-rows',
  row: 'sx-ticket',
  rowText: 'sx-ticket-text',
  detail: 'sx-note',
  rowSide: 'sx-ticket-side',
  stepper: 'sx-stepper',
  stepperButton: 'sx-stepper-button',
  stepperValue: 'sx-stepper-value',
  seats: 'sx-eyebrow sx-accent',
  problem: 'sx-accent',
  button: 'sx-button',
  hint: 'sx-note',
  shipping: 'sx-note',
  pricePlaceholder: 'sx-blank sx-blank--price',
  stepperPlaceholder: 'sx-blank sx-blank--stepper',
  buttonPlaceholder: 'sx-blank sx-blank--button',
};
const STYLES = `
.sx-tickets { display: grid; gap: 14px; justify-items: start; outline: none; }
.sx-tickets section, .sx-notice { width: 100%; box-sizing: border-box; }
.sx-tickets p, .sx-tickets h2 { margin: 0; }
.sx-tickets :focus-visible { outline: 2px solid var(--sx-accent); outline-offset: 2px; }
.sx-facts { display: grid; gap: 4px; margin: 0; }
.sx-facts dd { margin: 0 0 10px; }
.sx-notice { display: grid; gap: 8px; padding: 16px; border: 1px solid var(--sx-line); background: var(--sx-band); }
.sx-rows { list-style: none; margin: 0; padding: 0; }
.sx-ticket { display: flex; justify-content: space-between; gap: 20px; padding: 14px 0; border-bottom: 1px solid var(--sx-line); }
.sx-ticket-text { display: grid; gap: 2px; align-content: start; min-width: 0; overflow-wrap: anywhere; }
.sx-ticket-side { display: grid; gap: 6px; justify-items: end; align-content: start; flex: none; }
.sx-blank { display: block; background: var(--sx-line); border-radius: 4px; }
.sx-blank--price { width: 120px; height: 16px; }
.sx-blank--stepper { width: 104px; height: 40px; }
.sx-blank--button { width: 190px; height: 42px; }
`;
const cartTheme = {
  colors: {
    surface: '#ffffff', surfaceWarm: '#fbf8f3', border: '#e4dbd0', textPrimary: '#2b2420',
    textSecondary: '#55483f', textMuted: '#6b6b6b', textFaint: '#6b6b6b', accent: '#7b2d26',
    accentText: '#ffffff', wishlist: '#7b2d26', wishlistTint: '#f3e3e1', badgeNeutralBg: '#eeeeee',
  },
  fonts: { display: 'Georgia, serif', body: 'system-ui, sans-serif' },
  showLineImages: false,
};

/** Answers every add with the cart as shown, or refuses it for want of seats. */
const cartAdapter = (refuses: boolean): CartAdapter => {
  const shown = async () => {
    const { cart } = cartStore.getSnapshot();
    if (!cart) throw new Error('The story has no cart.');
    return cart;
  };
  return {
    getCart: shown,
    addItem: () => {
      if (!refuses) return shown();
      return Promise.reject(
        new CartRequestError({
          code: 'ticket_refused',
          message: 'Refused',
          status: 400,
          refusal: { reason: 'ticket_not_enough_seats', itemIds: [] },
        }),
      );
    },
    updateItem: shown,
    removeItem: shown,
    createCheckout: async () => ({ url: '#' }),
  };
};

interface StoryProps {
  /** What the live read answers, over the event; or how it goes wrong. */
  live: Partial<PublicEvent> | 'loading' | 'failed' | 'not-found';
  /** What the page was built with, over the event. */
  built: Partial<PublicEvent>;
  cartRefuses: boolean;
}

function EventTicketsStory({ live, built, cartRefuses }: StoryProps) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const realFetch = window.fetch;
    window.fetch = async (input, init) => {
      if (!String(input).startsWith('https://store.example/')) return realFetch(input, init);
      if (live === 'loading') return new Promise(() => {});
      if (live === 'failed') throw new TypeError('offline');
      if (live === 'not-found') return new Response(null, { status: 404 });
      return Response.json({ ...EVENT, ...live });
    };
    cartStore.configure({
      adapter: cartAdapter(cartRefuses),
      initialCart: {
        id: 'story', currency: 'USD', itemCount: 0, subtotal: 0, checkoutUrl: '', lines: [],
        updatedAt: '',
      },
    });
    setReady(true);
    return () => {
      window.fetch = realFetch;
    };
  }, [live, cartRefuses]);

  return (
    <div className="sx-look-cellar">
      <style>{EXAMPLE_STYLES + STYLES}</style>
      <div className="sx-stage">
        <h1>{EVENT.name}</h1>
        {ready ? (
          <EventTickets
            event={eventPageOf({ ...EVENT, ...built }, { storeUrl: '#store' })}
            storefrontApi={{ baseUrl: 'https://store.example', publishableKey: 'pk' }}
            classes={classes}
          />
        ) : null}
      </div>
      <CartSidebar theme={cartTheme} ticketCopy={ticketCartCopy} />
    </div>
  );
}

const meta: Meta<StoryProps> = {
  title: 'EventTickets',
  render: (args) => <EventTicketsStory {...args} />,
  args: { live: {}, built: {}, cartRefuses: false },
};
export default meta;
type Story = StoryObj<StoryProps>;

export const OnSale: Story = {};
/** Fourteen seats left: the store gives no count, and the cart has the last word. */
export const ThreeTypes: Story = {
  args: { live: { ticketClasses: [GENERAL, TABLE_FOR_FOUR, TABLE_FOR_EIGHT] } },
};
export const ThreeTypesSevenSeatsLeft: Story = {
  args: {
    live: {
      seatAvailability: { kind: 'low', remaining: 7 },
      ticketClasses: [
        { ...GENERAL, seatAvailability: { kind: 'low', remaining: 7 }, maxPurchasableQuantity: 7 },
        {
          ...TABLE_FOR_FOUR,
          seatAvailability: { kind: 'low', remaining: 1 },
          maxPurchasableQuantity: 1,
        },
        { ...TABLE_FOR_EIGHT, seatAvailability: { kind: 'sold_out' }, maxPurchasableQuantity: 0 },
      ],
    },
  },
};
export const SoldOut: Story = {
  args: {
    live: {
      seatAvailability: { kind: 'sold_out' },
      ticketClasses: [
        { ...GENERAL, seatAvailability: { kind: 'sold_out' }, maxPurchasableQuantity: 0 },
      ],
    },
  },
};
export const NotOpenYet: Story = {
  args: { live: { salesWindow: { kind: 'not_yet_open', opensAt: `${YEAR}-02-01T18:00:00.000Z` } } },
};
export const SalesEnded: Story = {
  args: { live: { salesWindow: { kind: 'closed', closedAt: `${YEAR}-05-08T06:59:00.000Z` } } },
};
export const MembersOnly: Story = { args: { live: { membersOnly: true } } };
export const Past: Story = {
  args: {
    built: { startsAt: '2020-05-16T18:00:00.000Z' },
    live: { startsAt: '2020-05-16T18:00:00.000Z' },
  },
};
/** Built for one date; the live read answers another, and a new place. */
export const Moved: Story = {
  args: {
    live: {
      startsAt: `${YEAR}-05-23T19:00:00.000Z`,
      location: { id: 'b', name: 'The Barn', address: null },
    },
  },
};
export const Loading: Story = { args: { live: 'loading' } };
export const DidNotLoad: Story = { args: { live: 'failed' } };
export const NoLongerListed: Story = { args: { live: 'not-found' } };
/** Press "Add to cart": the ticket's own line says why. */
export const CartRefuses: Story = { args: { cartRefuses: true } };
