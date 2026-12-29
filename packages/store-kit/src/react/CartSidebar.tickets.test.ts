// Event tickets in the cart, as a shopper sees them: the sidebar, the cart store
// and the live adapter together over a pretend store that answers as wine-turbo's
// public API contract says (`cartLineEventOutput`, `ticketRefusalDataSchema`).
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cartStore } from '../cart/cart-store.js';
import type { CartLineView } from '../cart/cart-types.js';
import { createStorefrontApiCartAdapter } from '../cart/storefront-api-cart-adapter.js';
import FIXTURE from '../events/__fixtures__/event.json';
import {
  EVENT_COPY,
  eventPageOf,
  type PublicEventTicketClass,
  ticketAddInput,
  ticketCartCopy,
} from '../events/index.js';
import { eventSchema } from '../events/schemas.js';
import { CartSidebar, type CartSidebarProps } from './CartSidebar.js';
import { exampleCartSidebarThemes } from './cart-sidebar-example-themes.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'https://api.example.com/public/v1';
const EVENT = eventSchema.parse(FIXTURE);
const PAGE = eventPageOf(EVENT, { storeUrl: 'https://store.example/products/bubbles-and-brunch' });
const [GENERAL] = EVENT.ticketClasses;
const TABLE: PublicEventTicketClass = {
  ...GENERAL,
  productVariationId: 'var-table',
  name: 'Table for four',
  price: 48000,
  seatsPerUnit: 4,
};
const CLASSES = [GENERAL, TABLE];
const WINE = { productId: 'syrah', purchaseOptionId: 'var-syrah', quantity: 1 };

interface Item {
  id: string;
  productVariationId: string;
  quantity: number;
}

/** The pretend store. `seats` is what is left; `closedFor` is the reason it
 * refuses every ticket. Lowering a ticket's quantity is accepted like removing
 * it, though the cart may still not fit; checkout refuses what does not. Its
 * messages are ones no shopper should read. */
class Platform {
  items: Item[] = [];
  seats = 100;
  closedFor: string | null = null;
  requests: string[] = [];
  /** What a ticket class costs now, when it is not what the page read. */
  prices: Record<string, number> = {};
  /** A promotion's cents off each ticket: a line's `price` has it taken off
   * already, and the quote names the whole saving. */
  centsOff = 0;
  /** The variations a refused checkout names. */
  checkoutNames: (item: Item) => boolean = () => true;
  /** When set, checkout decides at once and answers when this settles. */
  checkoutAnswers: Promise<void> | null = null;
  failsRemovals = false;

  private seatsOf = ({ productVariationId, quantity }: Item) =>
    quantity *
    (CLASSES.find((c) => c.productVariationId === productVariationId)?.seatsPerUnit ?? 0);

  private refusalFor(items: Item[], extra: object = {}) {
    if (items.reduce((sum, item) => sum + this.seatsOf(item), 0) === 0) return null;
    const refuse = (data: object) =>
      Response.json(
        { code: 'BAD_REQUEST', message: 'PLATFORM: 37 seats', data: { ...data, ...extra } },
        { status: 400 },
      );
    if (this.closedFor) return refuse({ reason: this.closedFor });
    if (items.reduce((sum, item) => sum + this.seatsOf(item), 0) <= this.seats) return null;
    const seatAvailability = { kind: 'low', remaining: this.seats };
    return refuse({ reason: 'ticket_not_enough_seats', seatAvailability });
  }

  private line = (item: Item) => {
    const ticket = CLASSES.find((c) => c.productVariationId === item.productVariationId);
    return ticket
      ? {
          ...item,
          kind: 'catalog',
          issues: 'ticket',
          name: EVENT.name,
          storedName: `${EVENT.name} — ${ticket.name}`,
          productSlug: EVENT.slug,
          listPrice: this.prices[ticket.productVariationId] ?? ticket.price,
          price: (this.prices[ticket.productVariationId] ?? ticket.price) - this.centsOff,
          event: {
            id: EVENT.id,
            startsAt: EVENT.startsAt,
            timezone: EVENT.timezone,
            ticketClassName: ticket.name,
          },
        }
      : {
          ...item,
          kind: 'catalog',
          issues: 'none',
          name: 'Syrah',
          productSlug: 'syrah',
          price: 4000,
        };
  };

  fetch = async (url: string, init: RequestInit = {}) => {
    const request = `${init.method ?? 'GET'} ${url.slice(BASE.length)}`;
    this.requests.push(request);
    const body = init.body ? JSON.parse(init.body as string) : {};
    const [, , , , id] = request.split(' ')[1].split('/');
    const isTicket = (item: Item) => this.seatsOf({ ...item, quantity: 1 }) > 0;

    if (request === 'POST /checkout/session') {
      const answer =
        this.refusalFor(this.items, {
          itemIds: this.items.filter((i) => isTicket(i) && this.checkoutNames(i)).map((i) => i.id),
        }) ?? Response.json({ checkoutUrl: `${location.origin}/#checkout`, sessionId: 's' });
      await this.checkoutAnswers;
      return answer;
    }
    if (request === 'POST /checkout/quote') {
      const count = this.items.filter(isTicket).reduce((sum, item) => sum + item.quantity, 0);
      const net = this.items.map(this.line).reduce((sum, i) => sum + i.price * i.quantity, 0);
      const promotion = { id: 'promo', name: 'Early Bird', description: '' };
      const applied = this.centsOff > 0 ? [promotion] : [];
      const calculation = {
        subtotal: net + count * this.centsOff,
        totalDiscount: count * this.centsOff,
        appliedPromotions: applied.map(() => ({
          promotion,
          discountAmount: count * this.centsOff,
        })),
        promotionDisplay: {
          progress: [],
          appliedPromotions: applied.map((each) => ({ ...each, hasFreeShipping: false })),
        },
      };
      return Response.json({ drafts: [{ calculation }] });
    }
    if (request === 'POST /carts/current/items' || request.startsWith('PATCH')) {
      const next = id
        ? this.items.map((item) => (item.id === id ? { ...item, quantity: body.quantity } : item))
        : [...this.items, { ...body, id: `item-${body.productVariationId}` }];
      const written = next.find((item) => item.id === (id ?? `item-${body.productVariationId}`));
      const held = this.items.find((item) => item.id === written?.id);
      const isLower = held !== undefined && body.quantity < held.quantity;
      const refusal = written && isTicket(written) && !isLower ? this.refusalFor(next) : null;
      if (refusal) return refusal;
      this.items = next;
      return Response.json({ draftId: 'd', itemId: written?.id });
    }
    if (request.startsWith('DELETE')) {
      if (this.failsRemovals) return Response.json({ message: 'PLATFORM' }, { status: 500 });
      this.items = this.items.filter((item) => item.id !== id);
      return Response.json({});
    }
    return Response.json({ id: 'd', items: this.items.map(this.line) });
  };
}

function adapterOver(over: Platform) {
  return createStorefrontApiCartAdapter({
    baseUrl: BASE,
    publishableKey: 'pk_test',
    fetcher: over.fetch as unknown as typeof fetch,
    tokenStorage: { getCartToken: () => 't', setCartToken: () => {}, clearCartToken: () => {} },
  });
}

let platform: Platform;
let root: Root;
let container: HTMLElement;

function openCart(props: Partial<CartSidebarProps> = {}) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => cartStore.openSidebar());
  act(() =>
    root.render(
      createElement(CartSidebar, {
        theme: exampleCartSidebarThemes.noir,
        ticketCopy: ticketCartCopy,
        ...props,
      }),
    ),
  );
}

/** Longer than the cart's write debounce, and its answers. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(1500));
const add = async (...inputs: Parameters<typeof cartStore.addItem>[0][]) => {
  await act(async () => {
    for (const input of inputs) await cartStore.addItem(input);
  });
  await settle();
};
const tickets = (ticketClass: PublicEventTicketClass, quantity: number) =>
  ticketAddInput(PAGE, EVENT, { ticketClass, quantity });

const lineOf = (text: string) => {
  const line = [...container.querySelectorAll('.pgc-item')].find((item) =>
    item.textContent?.includes(text),
  );
  if (!line) throw new Error(`no line with ${text}`);
  return line;
};
const messageOn = (text: string) => lineOf(text).querySelector('[role="alert"]')?.textContent;
const press = async (button: Element | null) => {
  act(() => (button as HTMLButtonElement).click());
  await settle();
};
const less = (text: string) => press(lineOf(text).querySelector('[aria-label^="Decrease"]'));
const more = (text: string) => press(lineOf(text).querySelector('[aria-label^="Increase"]'));
const remove = (text: string) => press(lineOf(text).querySelector('.pgc-remove'));
const checkoutButton = () => container.querySelector<HTMLButtonElement>('.pgc-primary');

beforeEach(() => {
  vi.useFakeTimers();
  platform = new Platform();
  cartStore.configure({
    adapter: adapterOver(platform),
    initialCart: null,
  });
});

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('a ticket line', () => {
  const CAPTION = 'General · Sun, May 16, 2027 · 11:00 AM';

  it('shows the event, the ticket type and the date, before and after a reload', async () => {
    openCart();
    await add(tickets(GENERAL, 2));
    const added = lineOf(CAPTION).textContent;
    expect(added).toContain('Bubbles and Brunch');
    expect(added).toContain('$250');

    act(() => root.unmount());
    const { items } = platform;
    expect(items).toEqual([
      { id: 'item-var-general', productVariationId: 'var-general', quantity: 2 },
    ]);
    cartStore.configure({ adapter: adapterOver(platform), initialCart: null });
    openCart();
    await settle();
    expect(lineOf(CAPTION).textContent).toBe(added);
    expect(container.querySelector('.pgc-name')?.textContent).toBe('Bubbles and Brunch');
  });

  it("takes the event from the store's answer when the add did not carry it", async () => {
    openCart();
    const { event: _event, ...bare } = tickets(GENERAL, 1);
    await add(bare);
    expect(lineOf(CAPTION)).toBeTruthy();
  });

  it('sits beside wine, which is unchanged', async () => {
    openCart();
    await add(tickets(GENERAL, 1), tickets(TABLE, 1), {
      ...WINE,
      display: { title: 'Syrah', unitPrice: 4000 },
    });
    expect(container.querySelectorAll('.pgc-item')).toHaveLength(3);
    expect(lineOf('Syrah').querySelector('.pgc-includes')).toBeNull();
    expect(lineOf('Table for four · Sun, May 16, 2027')).toBeTruthy();
    expect(platform.items).toHaveLength(3);
    expect(checkoutButton()?.textContent).toBe('Checkout');
  });

  it('has no caption, and nothing else changed, without the ticket words', async () => {
    openCart({ ticketCopy: undefined });
    await add(tickets(GENERAL, 1));
    expect(container.querySelector('.pgc-includes')).toBeNull();
  });

  it('is captioned by a custom mapper that carries its event', async () => {
    const mapLine: CartSidebarProps['mapLine'] = (line): CartLineView => ({
      id: line.id,
      productId: line.productId,
      title: line.title,
      unitPrice: line.unitPrice,
      purchaseQty: line.quantity,
      mode: 'purchase',
      event: line.event,
    });
    openCart({ mapLine });
    await add(tickets(GENERAL, 1));
    expect(lineOf(CAPTION)).toBeTruthy();
  });
});

describe("a ticket's price", () => {
  const amount = (selector: string) => container.querySelector(selector)?.textContent;

  it('is the store’s, whatever the page read', async () => {
    openCart();
    await add(tickets(GENERAL, 1));
    platform.prices['var-general'] = 14000;
    await add(tickets({ ...GENERAL, price: 15000 }, 1));
    expect(lineOf('General').querySelector('.pgc-price')?.textContent).toBe('$140');
    expect(amount('.pgc-total-sub')).toBe('$280');
    await less('General');
    expect(lineOf('General').querySelector('.pgc-price')?.textContent).toBe('$140');
  });

  it('has a promotion taken off once', async () => {
    platform.centsOff = 1250;
    openCart();
    await add(tickets(GENERAL, 1));
    await more('General');
    expect(lineOf('General').querySelector('.pgc-price')?.textContent).toBe('$125');
    expect(amount('.pgc-total-sub')).toBe('$250');
    expect(amount('.pgc-total-promo-amt')).toBe('−$25');
    expect(amount('.pgc-total-final .pgc-total-sub')).toBe('$225');
  });
});

describe('a cart used by keyboard or screen reader', () => {
  const names = (text: string) =>
    [...lineOf(text).querySelectorAll('button')].map(
      (button) => button.getAttribute('aria-label') ?? button.textContent,
    );

  it('names the ticket type on each control, and leaves wine as it was', async () => {
    openCart();
    await add(tickets(GENERAL, 1), tickets(TABLE, 1), {
      ...WINE,
      display: { title: 'Syrah', unitPrice: 4000 },
    });
    expect(names('General')).toEqual([
      'Remove Bubbles and Brunch General',
      'Decrease Bubbles and Brunch General quantity',
      'Increase Bubbles and Brunch General quantity',
    ]);
    expect(names('Table for four')[0]).toBe('Remove Bubbles and Brunch Table for four');
    expect(names('Syrah')).toEqual([
      'Remove',
      'Decrease Syrah quantity',
      'Increase Syrah quantity',
    ]);
    expect(lineOf('General').querySelector('.pgc-remove')?.textContent).toBe('Remove');
  });

  for (const [what, text] of [
    ['wine', 'Syrah'],
    ['a refused ticket', 'General'],
  ])
    it(`keeps its place while the quantity of ${what} changes`, async () => {
      openCart();
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Close cart');
      await add({ ...WINE, display: { title: 'Syrah', unitPrice: 4000 } }, tickets(GENERAL, 1));
      platform.seats = 1;
      const plus = lineOf(text).querySelector<HTMLButtonElement>('[aria-label^="Increase"]');
      plus?.focus();
      await more(text);
      expect(document.activeElement).toBe(plus);
    });

  it('goes to Close when the line it was on is removed', async () => {
    openCart();
    await add(tickets(GENERAL, 1), tickets(TABLE, 1));
    lineOf('General').querySelector<HTMLButtonElement>('.pgc-remove')?.focus();
    await remove('General');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close cart');
  });
});

describe('a line whose removal fails', () => {
  for (const [what, text] of [
    ['wine', 'Syrah'],
    ['a ticket', 'General'],
  ])
    for (const [how, takeAway] of [
      ['minus at quantity one', less],
      ['Remove', remove],
    ] as const)
      it(`comes back with its error, for ${what} and ${how}, and can be settled`, async () => {
        openCart();
        await add({ ...WINE, display: { title: 'Syrah', unitPrice: 4000 } }, tickets(GENERAL, 1));
        platform.failsRemovals = true;
        await takeAway(text);
        expect(container.querySelectorAll('.pgc-item')).toHaveLength(2);
        expect(messageOn(text)).toBeTruthy();
        // The drawer shows what the store has, so checkout is open.
        expect(checkoutButton()?.disabled).toBe(false);

        await more(text);
        expect(messageOn(text)).toBeUndefined();
        expect(checkoutButton()?.disabled).toBe(false);
        expect(platform.items.map((item) => item.quantity).sort()).toEqual([1, 2]);

        await less(text);
        await takeAway(text);
        expect(messageOn(text)).toBeTruthy();
        platform.failsRemovals = false;
        await takeAway(text);
        expect(container.querySelectorAll('.pgc-item')).toHaveLength(1);
        expect(checkoutButton()?.disabled).toBe(false);
        expect(platform.items).toHaveLength(1);
      });
});

describe('a refused ticket', () => {
  const REFUSALS = [
    ['ticket_sales_not_open', "Tickets aren't on sale yet"],
    ['ticket_sales_closed', 'Online ticket sales have closed'],
    ['ticket_not_listed', 'Online ticket sales have closed'],
    ['ticket_sold_out', 'Sold out'],
    ['ticket_not_enough_seats', 'Not enough seats left. Lower a quantity to continue.'],
  ] as const;

  const refuseFor = (reason: string) => {
    if (reason === 'ticket_not_enough_seats') platform.seats = 1;
    else platform.closedFor = reason;
  };

  for (const [reason, sentence] of REFUSALS) {
    it(`${reason}: says so on its own line, on an add, a change and a checkout`, async () => {
      openCart();
      await add({ ...WINE, display: { title: 'Syrah', unitPrice: 4000 } });
      await add(tickets(GENERAL, 2));
      expect(messageOn('General')).toBeUndefined();

      refuseFor(reason);
      await press(checkoutButton());
      expect(messageOn('General')).toBe(sentence);
      expect(messageOn('Syrah')).toBeUndefined();
      expect(container.querySelector('.pgc-error')?.textContent).toBe(sentence);
      expect(checkoutButton()?.textContent).toBe('Review cart');
      expect(checkoutButton()?.disabled).toBe(true);

      await more('General');
      expect(messageOn('General')).toBe(sentence);

      await remove('General');
      expect(container.querySelectorAll('.pgc-item')).toHaveLength(1);
      expect(container.querySelector('.pgc-error')).toBeNull();
      expect(checkoutButton()?.disabled).toBe(false);
      expect(platform.items.map((item) => item.productVariationId)).toEqual(['var-syrah']);

      await add(tickets(GENERAL, 2));
      expect(messageOn('General')).toBe(sentence);
      expect(document.body.textContent).not.toContain('PLATFORM');
      await remove('General');
      expect(checkoutButton()?.disabled).toBe(false);
    });
  }

  it('is put right by lowering its quantity', async () => {
    platform.seats = 2;
    openCart();
    await add(tickets(GENERAL, 4));
    expect(messageOn('General')).toBe(EVENT_COPY.notEnoughSeats);
    await less('General');
    expect(messageOn('General')).toBe(EVENT_COPY.notEnoughSeats);
    await less('General');
    expect(messageOn('General')).toBeUndefined();
    expect(checkoutButton()?.textContent).toBe('Checkout');
    expect(platform.items[0].quantity).toBe(2);
  });

  it('is put right by adding it again once seats are back', async () => {
    platform.seats = 1;
    openCart();
    await add(tickets(GENERAL, 2));
    expect(messageOn('General')).toBe(EVENT_COPY.notEnoughSeats);
    platform.seats = 100;
    await add(tickets(GENERAL, 1));
    expect(messageOn('General')).toBeUndefined();
    expect(checkoutButton()?.disabled).toBe(false);
    expect(platform.items.map((item) => item.quantity)).toEqual([3]);
  });

  describe('by a checkout that answers late', () => {
    /** Two General and a table with five seats left; the refusal arrives after `meanwhile`. */
    const refusedAfter = async (meanwhile: () => Promise<void>) => {
      openCart();
      await add(tickets(GENERAL, 2), tickets(TABLE, 1));
      platform.seats = 5;
      platform.checkoutNames = (item) => item.productVariationId === 'var-general';
      let answer = () => {};
      platform.checkoutAnswers = new Promise((resolve) => {
        answer = resolve;
      });
      await press(checkoutButton());
      await meanwhile();
      answer();
      await settle();
    };

    it('leaves alone a line the shopper has lowered since, and can be tried again', async () => {
      await refusedAfter(() => less('General'));
      expect(platform.items[0].quantity).toBe(1);
      expect(messageOn('General')).toBeUndefined();
      expect(checkoutButton()?.textContent).toBe('Checkout');
      expect(checkoutButton()?.disabled).toBe(false);

      location.hash = '';
      await press(checkoutButton());
      expect(location.hash).toBe('#checkout');
    });

    it('marks the line when its quantity is the one refused', async () => {
      await refusedAfter(async () => {
        await less('General');
        platform.seats = 6;
        await more('General');
        expect(messageOn('General')).toBeUndefined();
      });
      expect(messageOn('General')).toBe(EVENT_COPY.notEnoughSeats);
      expect(checkoutButton()?.disabled).toBe(true);
    });
  });

  it('lets a shopper lower two lines that both hold too much, then check out', async () => {
    openCart();
    await add(tickets(GENERAL, 4));
    await add(tickets(TABLE, 2));
    platform.seats = 5;
    await press(checkoutButton());
    for (let i = 0; i < 3; i++) await less('General');
    expect(messageOn('General')).toBeUndefined();
    expect(messageOn('Table for four')).toBe(EVENT_COPY.notEnoughSeats);
    await less('Table for four');
    expect(messageOn('Table for four')).toBeUndefined();
    expect(platform.items.map((item) => item.quantity)).toEqual([1, 1]);
    expect(checkoutButton()?.textContent).toBe('Checkout');
    await press(checkoutButton());
    expect(location.hash).toBe('#checkout');
  });

  it('marks only the lines a refused checkout names', async () => {
    openCart();
    await add(tickets(GENERAL, 1));
    await add(tickets(TABLE, 1));
    platform.closedFor = 'ticket_not_listed';
    platform.checkoutNames = (item) => item.productVariationId === 'var-table';
    await press(checkoutButton());
    expect(messageOn('General')).toBeUndefined();
    expect(messageOn('Table for four')).toBe(EVENT_COPY.closedTitle);
  });

  it('is not sent again until the shopper changes that line', async () => {
    openCart();
    await add({ ...WINE, quantity: 3, display: { title: 'Syrah', unitPrice: 4000 } });
    await add(tickets(TABLE, 2));
    platform.seats = 8;
    await add(tickets(GENERAL, 2));
    expect(messageOn('General')).toBe(EVENT_COPY.notEnoughSeats);
    platform.seats = 100;
    platform.requests = [];
    const writes = () => platform.requests.filter((r) => /carts/.test(r) && !r.startsWith('GET'));

    await less('Syrah');
    await less('Table for four');
    await remove('Table for four');
    expect(writes()).toEqual([
      'PATCH /carts/current/items/item-var-syrah',
      'PATCH /carts/current/items/item-var-table',
      'DELETE /carts/current/items/item-var-table',
    ]);
    expect(messageOn('General')).toBe(EVENT_COPY.notEnoughSeats);

    platform.requests = [];
    await less('General');
    expect(writes()).toEqual(['POST /carts/current/items']);
    expect(messageOn('General')).toBeUndefined();
  });

  it('is placed on its line after a reload too, by the id the store names', async () => {
    platform.items = [{ id: 'item-9', productVariationId: 'var-general', quantity: 2 }];
    openCart();
    await settle();
    platform.closedFor = 'ticket_sales_closed';
    await press(checkoutButton());
    expect(messageOn('General')).toBe(EVENT_COPY.closedTitle);
  });

  it("shows the platform's message without the ticket words", async () => {
    platform.closedFor = 'ticket_sales_closed';
    openCart({ ticketCopy: undefined });
    await add(tickets(GENERAL, 1));
    expect(messageOn('Bubbles')).toBe('PLATFORM: 37 seats');
  });
});
