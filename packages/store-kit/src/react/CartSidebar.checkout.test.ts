// The drawer's Checkout button on the way to the store and back.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cartStore } from '../cart/cart-store.js';
import type { CartAdapter, CartSnapshot } from '../cart/cart-types.js';
import { CartSidebar } from './CartSidebar.js';
import { exampleCartSidebarThemes } from './cart-sidebar-example-themes.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CART: CartSnapshot = {
  id: 'cart',
  currency: 'USD',
  itemCount: 1,
  subtotal: 4500,
  checkoutUrl: '',
  lines: [
    {
      id: 'line-1',
      productId: 'cab',
      purchaseOptionId: 'var-cab',
      title: 'Cabernet',
      quantity: 1,
      unitPrice: 4500,
    },
  ],
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const PAY = 'https://store.example.com/pay';

let root: Root;
/** Answers the checkouts asked for so far. */
let answers: ((answer: { url: string }) => void)[];
const goTo = vi.fn();

const button = () => document.querySelector<HTMLButtonElement>('.pgc-primary');
const shown = () => [button()?.textContent, button()?.disabled];
const press = () => act(async () => button()?.click());
const answer = () => act(async () => answers.at(-1)?.({ url: PAY }));
const pageshow = (persisted: boolean) =>
  act(async () => {
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
  });

const OPEN = ['Checkout', false];
const BUSY = ['Saving...', true];

beforeEach(async () => {
  answers = [];
  goTo.mockClear();
  vi.spyOn(window.location, 'href', 'set').mockImplementation(goTo);
  const cart = async () => CART;
  const adapter: CartAdapter = {
    getCart: cart,
    addItem: cart,
    updateItem: cart,
    removeItem: cart,
    createCheckout: () => new Promise((resolve) => answers.push(resolve)),
  };
  cartStore.configure({ adapter, initialCart: CART });
  const container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(CartSidebar, { theme: exampleCartSidebarThemes.noir }));
    cartStore.openSidebar();
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('a page the Back button brings back takes a new checkout', async () => {
  expect(shown()).toEqual(OPEN);
  await press();
  await answer();
  expect(goTo).toHaveBeenCalledOnce();
  expect(shown()).toEqual(BUSY);

  await pageshow(true);
  expect(shown()).toEqual(OPEN);

  await press();
  expect(shown()).toEqual(BUSY);
  await answer();
  expect(goTo).toHaveBeenCalledTimes(2);
});

it('a double press starts one checkout, and the button stays off while the page leaves', async () => {
  await press();
  await press();
  // Back from elsewhere, with the answer still to come: the checkout goes on.
  await pageshow(true);
  await press();
  await answer();
  // The page's first load can end after the press.
  await pageshow(false);
  await press();

  expect(shown()).toEqual(BUSY);
  expect(answers).toHaveLength(1);
  expect(goTo).toHaveBeenCalledOnce();
});
