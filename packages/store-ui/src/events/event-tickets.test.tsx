// @vitest-environment happy-dom
// The ticket panel as a shopper meets it: the live read is answered from a
// fixture in the shape of wine-turbo's `eventOutput`, and the cart is the kit's
// own over an adapter that records what it is asked to add.
import {
  type CartAdapter,
  type CartAddInput,
  CartRequestError,
  cartStore,
} from '@bonafide/store-kit/cart';
import { EVENT_COPY, eventPageOf, type PublicEvent } from '@bonafide/store-kit/events';
import { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FIXTURE from '../../../store-kit/src/events/__fixtures__/event.json';
import { EventTickets } from './index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT = FIXTURE as PublicEvent;
const PAGE = eventPageOf(EVENT, { storeUrl: 'https://store.example/products/brunch' });
const [GENERAL] = EVENT.ticketClasses;
type TicketClass = typeof GENERAL;
const TABLE: TicketClass = {
  ...GENERAL,
  productVariationId: 'var-table',
  name: 'Table for four',
  note: null,
  price: 48000,
  seatsPerUnit: 4,
};
const low = (left: number): Partial<PublicEvent> => ({
  seatAvailability: { kind: 'low', remaining: left },
  ticketClasses: [
    {
      ...GENERAL,
      seatAvailability: { kind: 'low', remaining: left },
      maxPurchasableQuantity: left,
    },
  ],
});
const SOLD_OUT: Partial<PublicEvent> = {
  seatAvailability: { kind: 'sold_out' },
  ticketClasses: [
    { ...GENERAL, seatAvailability: { kind: 'sold_out' }, maxPurchasableQuantity: 0 },
  ],
};

const eventAnswer = (over: Partial<PublicEvent> = {}) => Response.json({ ...EVENT, ...over });
const fetcher = vi.fn<typeof fetch>();
const added: CartAddInput[] = [];
let refuseAdds = false;

const adapter: CartAdapter = (() => {
  const cart = () => {
    const current = cartStore.getSnapshot().cart;
    if (!current) throw new Error('no cart');
    return Promise.resolve(current);
  };
  return {
    getCart: cart,
    addItem: (input) => {
      added.push(input);
      if (refuseAdds)
        return Promise.reject(
          new CartRequestError({
            code: 'ticket_refused',
            message: 'm',
            status: 400,
            refusal: { reason: 'ticket_not_enough_seats', itemIds: [] },
          }),
        );
      return cart();
    },
    updateItem: cart,
    removeItem: cart,
    createCheckout: () => Promise.resolve({ url: '#' }),
  };
})();
const setUpCart = () =>
  cartStore.configure({
    adapter,
    initialCart: {
      id: 'cart',
      currency: 'USD',
      itemCount: 0,
      subtotal: 0,
      checkoutUrl: '',
      lines: [],
      updatedAt: '2027-03-01T00:00:00Z',
    },
  });

let root: Root;
let container: HTMLElement;

const panelFor = (event: typeof PAGE) => (
  <EventTickets
    event={event}
    storefrontApi={{ baseUrl: 'https://api.example/public/v1', publishableKey: 'pk_test' }}
  />
);

/** Builds the page's markup as a site does, ahead of time, then hydrates it. */
async function openPage(event = PAGE) {
  const panel = panelFor(event);
  container = document.createElement('div');
  container.innerHTML = renderToString(panel);
  document.body.append(container);
  const built = container.textContent;
  await act(async () => {
    root = hydrateRoot(container, panel);
  });
  return built;
}

const text = () => container.textContent ?? '';
const notice = () => container.querySelector('[role="status"]')?.textContent;
const facts = () => [...container.querySelectorAll('dd')].map((fact) => fact.textContent);
const comeBack = () => act(async () => document.dispatchEvent(new Event('visibilitychange')));
const button = (name: string) =>
  [...container.querySelectorAll('button')].find(
    (each) => (each.getAttribute('aria-label') ?? each.textContent) === name,
  );
const press = (name: string) =>
  act(async () => {
    const found = button(name);
    if (!found) throw new Error(`no button "${name}" in: ${text()}`);
    found.click();
  });
const quantity = (name = 'General') =>
  container.querySelector(`output[aria-label="${name}"]`)?.textContent;

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-03-01T18:00:00Z') });
  vi.stubGlobal('fetch', fetcher);
  fetcher.mockReset().mockImplementation(async () => eventAnswer());
  added.length = 0;
  refuseAdds = false;
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('before the page has a cart', () => {
  it('holds the button back until CartRuntime sets one up', async () => {
    await openPage();
    expect(button('Add to cart · $125')?.disabled).toBe(true);
    await act(async () => setUpCart());
    expect(button('Add to cart · $125')?.disabled).toBe(false);
  });
});

describe('the ticket panel', () => {
  beforeEach(setUpCart);

  it('is built with the ticket names and no price, then reads them in the browser', async () => {
    const built = await openPage();
    expect(built).toContain('General');
    expect(built).toContain(EVENT_COPY.loading);
    expect(built).not.toContain('$');

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(`https://api.example/public/v1/events/${EVENT.id}`);
    expect(init?.cache).toBe('no-store');
    expect(text()).toContain('$125 per ticket');
    expect(text()).toContain('Online sales close Friday, May 7 at 11:59 PM PDT.');
    expect(text()).toContain(EVENT_COPY.noShipping);
    expect(text()).not.toMatch(/left/i);
    // React logs a hydration mismatch as an error.
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('says it is busy until the read answers', async () => {
    let answer: (response: Response) => void = () => {};
    fetcher.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await openPage();
    const panel = container.firstElementChild;
    expect(panel?.getAttribute('aria-busy')).toBe('true');
    expect(button('Choose tickets')).toBeUndefined();
    await act(async () => answer(eventAnswer()));
    expect(panel?.getAttribute('aria-busy')).toBe('false');
  });

  it('lets a shopper choose any quantity while seats are available', async () => {
    await openPage();
    expect(quantity()).toBe('1');
    for (let i = 0; i < 11; i++) await press('Add one General ticket');
    expect(quantity()).toBe('12');
    expect(button('Add to cart · $1,500')?.disabled).toBe(false);
    for (let i = 0; i < 12; i++) await press('Remove one General ticket');
    expect(quantity()).toBe('0');
    expect(button('Remove one General ticket')?.disabled).toBe(true);
    expect(button('Choose tickets')?.disabled).toBe(true);
  });

  it('stops at what the store allows when seats are low', async () => {
    fetcher.mockImplementation(async () => eventAnswer(low(3)));
    await openPage();
    expect(text()).toContain('Only 3 left');
    await press('Add one General ticket');
    await press('Add one General ticket');
    expect(quantity()).toBe('3');
    expect(button('Add one General ticket')?.disabled).toBe(true);
  });

  it('announces each quantity', async () => {
    await openPage();
    expect(container.querySelector('output')?.getAttribute('aria-live')).toBe('polite');
  });

  it('adds every chosen ticket type with one press, and opens the cart', async () => {
    fetcher.mockImplementation(async () => eventAnswer({ ticketClasses: [GENERAL, TABLE] }));
    await openPage();
    expect(button('Choose tickets')?.disabled).toBe(true);
    await press('Add one General ticket');
    await press('Add one General ticket');
    await press('Add one Table for four ticket');
    expect(text()).toContain('Admits 4 guests');
    await press('Add to cart · $730');

    expect(cartStore.getSnapshot().isSidebarOpen).toBe(true);
    const event = {
      id: EVENT.id,
      startsAt: EVENT.startsAt,
      timezone: EVENT.timezone,
    };
    expect(cartStore.getSnapshot().cart?.lines).toMatchObject([
      { title: 'Bubbles and Brunch', quantity: 2, unitPrice: 12500, event: { ...event, ticketClassName: 'General' } },
      { title: 'Bubbles and Brunch', quantity: 1, unitPrice: 48000, event: { ...event, ticketClassName: 'Table for four' } },
    ]);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(added).toMatchObject([
      { purchaseOptionId: 'var-general', quantity: 2, display: { unitPrice: 12500 } },
      { purchaseOptionId: 'var-table', quantity: 1, display: { unitPrice: 48000 } },
    ]);
  });

  it('says when the chosen tickets need more seats than are left', async () => {
    const seatAvailability = { kind: 'low', remaining: 8 } as const;
    fetcher.mockImplementation(async () =>
      eventAnswer({
        seatAvailability,
        ticketClasses: [
          { ...GENERAL, seatAvailability, maxPurchasableQuantity: 8 },
          { ...TABLE, seatAvailability: { kind: 'low', remaining: 2 }, maxPurchasableQuantity: 2 },
        ],
      }),
    );
    await openPage();
    await press('Add one Table for four ticket');
    await press('Add one Table for four ticket');
    await press('Add one General ticket');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(EVENT_COPY.notEnoughSeats);
    expect(button('Choose tickets')?.disabled).toBe(true);
  });

  const OFF_SALE: [string, Partial<PublicEvent>, string][] = [
    [
      'not open',
      { salesWindow: { kind: 'not_yet_open', opensAt: '2027-04-01T17:00:00.000Z' } },
      'Tickets go on sale Thursday, April 1 at 10:00 AM PDT',
    ],
    [
      'closed',
      { salesWindow: { kind: 'closed', closedAt: '2027-02-08T07:59:00.000Z' } },
      'Closed Sunday, February 7 at 11:59 PM PST.',
    ],
    ['members only', { membersOnly: true }, EVENT_COPY.membersBody],
    ['sold out', SOLD_OUT, EVENT_COPY.soldOutBody],
  ];
  for (const [state, over, sentence] of OFF_SALE)
    it(`offers no quantity and no button when ${state}`, async () => {
      fetcher.mockImplementation(async () => eventAnswer(over));
      await openPage();
      expect(container.querySelector('[role="status"]')?.textContent).toContain(sentence);
      expect(text()).toContain('$125 per ticket');
      expect(container.querySelector('button, output')).toBeNull();
      const link = container.querySelector('a');
      expect(link?.textContent).toBe(over.membersOnly ? EVENT_COPY.membersAction : undefined);
      if (link) expect(link.href).toBe(PAGE.storeUrl);
    });

  it('says sales have closed when the store no longer answers the event', async () => {
    fetcher.mockImplementation(async () => new Response(null, { status: 404 }));
    await openPage();
    expect(notice()).toBe(EVENT_COPY.closedTitle + EVENT_COPY.closedBody);
    expect(container.querySelector('ul')).toBeNull();
  });

  it('offers to try again after a failed read, and keeps the keyboard there', async () => {
    fetcher.mockImplementationOnce(async () => {
      throw new TypeError('offline');
    });
    await openPage();
    expect(text()).toContain('Tickets didn’t load');
    await press('Try again');
    expect(document.activeElement).toBe(container.firstElementChild);
    expect(text()).toContain('$125 per ticket');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('says a past event has passed, on the venue clock and once hydrated', async () => {
    vi.setSystemTime(new Date('2027-05-17T07:00:00Z'));
    const built = await openPage();
    expect(built).not.toContain(EVENT_COPY.past);
    expect(notice()).toBe(EVENT_COPY.past);
    expect(container.querySelector('ul, button')).toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('sells a moved event under its new date and place, from a page built before', async () => {
    vi.setSystemTime(new Date('2027-05-18T18:00:00Z'));
    const startsAt = '2027-05-23T19:00:00.000Z';
    fetcher.mockImplementation(async () =>
      eventAnswer({ startsAt, location: { id: 'b', name: 'The Barn', address: null } }),
    );
    const built = await openPage();
    expect(built).toContain('Sun, May 16, 2027 · 11:00 AM');
    expect(facts()).toEqual(['Sun, May 23, 2027 · 12:00 PM', 'The Barn']);
    await press('Add to cart · $125');
    expect(cartStore.getSnapshot().cart?.lines[0].event?.startsAt).toBe(startsAt);
  });

  it('reads again when the shopper comes back to the tab, keeping the rows meanwhile', async () => {
    await openPage();
    await press('Add one General ticket');
    let answer: (response: Response) => void = () => {};
    fetcher.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await comeBack();
    expect(quantity()).toBe('2');
    expect(text()).not.toContain(EVENT_COPY.loading);
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('false');
    const closed = { kind: 'closed', closedAt: '2027-05-08T06:59:00.000Z' } as const;
    await act(async () => answer(eventAnswer({ salesWindow: closed })));
    expect(notice()).toContain(EVENT_COPY.closedTitle);
  });

  it('reads again after the cart refuses one of its tickets, once per refusal', async () => {
    await openPage();
    refuseAdds = true;
    fetcher.mockImplementation(async () => eventAnswer(low(2)));
    await press('Add to cart · $125');
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Only 2 left');
    await act(async () => cartStore.closeSidebar());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not bring an old quantity back when seats return', async () => {
    await openPage();
    for (let i = 0; i < 4; i++) await press('Add one General ticket');
    fetcher.mockImplementation(async () => eventAnswer(low(2)));
    await comeBack();
    expect(quantity()).toBe('2');
    fetcher.mockImplementation(async () => eventAnswer());
    await comeBack();
    expect(quantity()).toBe('2');
  });

  it('starts from what is on sale now, not from what the page was built with', async () => {
    fetcher.mockImplementation(async () => eventAnswer({ ticketClasses: [GENERAL, TABLE] }));
    await openPage();
    expect([quantity(), quantity('Table for four')]).toEqual(['0', '0']);
  });

  it('reads again when the browser brings the page back', async () => {
    await openPage();
    fetcher.mockImplementation(async () => eventAnswer(low(2)));
    const back = Object.assign(new Event('pageshow'), { persisted: true });
    await act(async () => window.dispatchEvent(back));
    expect(text()).toContain('Only 2 left');
  });

  it('ignores a slow answer that a newer read has replaced', async () => {
    let slow: (response: Response) => void = () => {};
    fetcher.mockImplementationOnce(() => new Promise((resolve) => (slow = resolve)));
    await openPage();
    const back = Object.assign(new Event('pageshow'), { persisted: true });
    await act(async () => window.dispatchEvent(back));
    const newer = text();
    expect(newer).toContain('$125 per ticket');
    await act(async () => slow(eventAnswer(low(1))));
    expect(text()).toBe(newer);
  });

  describe('given another event', () => {
    const DINNER_CLASS = { ...GENERAL, productVariationId: 'var-dinner', name: 'Seat', price: 9000 };
    const DINNER = { id: 'event-2', slug: 'dinner', name: 'Dinner', ticketClasses: [DINNER_CLASS] };
    const DINNER_PAGE = eventPageOf({ ...EVENT, ...DINNER }, { storeUrl: PAGE.storeUrl });
    const show = (event: typeof PAGE) => act(async () => root.render(panelFor(event)));

    it('starts over: nothing of the first can be bought from the second', async () => {
      await openPage();
      await press('Add one General ticket');
      let answer: (response: Response) => void = () => {};
      fetcher.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
      await show(DINNER_PAGE);
      expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true');
      expect(container.querySelector('button, output')).toBeNull();
      expect(text()).not.toMatch(/General|\$/);

      await act(async () => answer(eventAnswer(DINNER)));
      expect(quantity('Seat')).toBe('1');
      await press('Add to cart · $90');
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(added).toMatchObject([
        { productId: 'dinner', purchaseOptionId: 'var-dinner', event: { id: 'event-2' } },
      ]);
    });

    it('starts over when the first comes back before the second has answered', async () => {
      await openPage();
      await press('Add one General ticket');
      fetcher.mockImplementation(() => new Promise(() => {}));
      await show(DINNER_PAGE);
      fetcher.mockImplementation(async () => eventAnswer());
      await show(PAGE);
      expect(quantity()).toBe('1');
    });
  });

  it('shows no seat number above ten, whatever the store says', async () => {
    for (const left of [1, 9, 10, 11, 40]) {
      fetcher.mockImplementation(async () => eventAnswer(low(left)));
      await openPage();
      for (const [, shown] of text().matchAll(/(\d+)\s*(?:seats?\s*)?left/gi))
        expect(Number(shown)).toBeLessThanOrEqual(10);
      expect(text().includes(`Only ${left} left`)).toBe(left <= 10);
      act(() => root.unmount());
      container.remove();
    }
    await openPage();
  });

  it('takes its styling from the site alone', async () => {
    await openPage();
    expect(container.querySelector('[class]')).toBeNull();
  });
});
