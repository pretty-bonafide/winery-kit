// @vitest-environment happy-dom
// The kit's cart controls while a sign-out runs: the drawer, a purchase panel and
// the ticket panel on one page, over the kit's own cart and session stores.
import { type CartAdapter, type CartSnapshot, cartStore } from '@bonafide/store-kit/cart';
import { eventPageOf, type PublicEvent } from '@bonafide/store-kit/events';
import { CartSidebar } from '@bonafide/store-kit/react';
import { customerSessionStore } from '@bonafide/store-kit/storefront-api';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import FIXTURE from '../../store-kit/src/events/__fixtures__/event.json';
import { exampleCartSidebarThemes } from '../../store-kit/src/react/cart-sidebar-example-themes.js';
import { EventTickets } from './events/index.js';
import { PurchasePanel } from './index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const API = { baseUrl: 'https://store.example.com/api', publishableKey: 'pk_test' };
const EVENT = FIXTURE as PublicEvent;
const WINE = { productId: 'syrah', purchaseOptionId: 'syrah', variantId: 'syrah' };
const CART: CartSnapshot = {
  id: 'cart-1',
  currency: 'USD',
  itemCount: 2,
  subtotal: 8400,
  checkoutUrl: '',
  lines: [{ ...WINE, id: 'line-1', title: 'Syrah', quantity: 2, unitPrice: 4200 }],
  updatedAt: '2027-03-01T00:00:00Z',
};
const answer = async () => CART;
const adapter: CartAdapter = {
  getCart: answer,
  addItem: answer,
  updateItem: answer,
  removeItem: answer,
  createCheckout: async () => ({ url: '#' }),
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('are off from the press until a refusal, then on again', async () => {
  vi.useFakeTimers({ now: new Date('2027-03-01T18:00:00Z') });
  let refuse = () => {};
  vi.stubGlobal('fetch', (input: string) =>
    input.endsWith('/auth/logout')
      ? new Promise<Response>((resolve) => {
          refuse = () => resolve(Response.json({}, { status: 503 }));
        })
      : Promise.resolve(Response.json(EVENT)),
  );
  cartStore.configure({ adapter, initialCart: CART });
  cartStore.openSidebar();
  customerSessionStore.configure({ storefrontApi: API });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <>
        <CartSidebar theme={exampleCartSidebarThemes.noir} />
        <PurchasePanel.Root cartSeed={{ slug: 'syrah', title: 'Syrah', fallbackUnitPriceCents: 4200 }}>
          <PurchasePanel.Stepper />
        </PurchasePanel.Root>
        <PurchasePanel.Root cartSeed={{ slug: 'merlot', title: 'Merlot', fallbackUnitPriceCents: 3000 }}>
          <PurchasePanel.AddToCart />
        </PurchasePanel.Root>
        <EventTickets
          event={eventPageOf(EVENT, { storeUrl: 'https://store.example.com' })}
          storefrontApi={API}
        />
      </>,
    ),
  );
  const off = () =>
    [...container.querySelectorAll('button')]
      .filter((button) => button.disabled)
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
  const offBefore = off();

  let signOut: Promise<unknown> = Promise.resolve();
  await act(async () => {
    signOut = customerSessionStore.signOut().catch(() => {});
  });
  expect(off().filter((name) => !offBefore.includes(name))).toEqual([
    'Remove',
    'Decrease Syrah quantity',
    'Increase Syrah quantity',
    'Saving...',
    'Decrease bottle',
    'Increase bottle',
    'ADD TO CART',
    'Add to cart · $125',
  ]);

  await act(async () => {
    refuse();
    await signOut;
  });
  expect(off()).toEqual(offBefore);
  act(() => root.unmount());
});
