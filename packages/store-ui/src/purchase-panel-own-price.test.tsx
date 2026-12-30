// @vitest-environment happy-dom
// What a customer with a price of their own reads in the panel: the real parts,
// with the stories' pretend store. A site that gave its panel classes before
// 0.22.0 is one of the two looks.
import { customerSessionStore } from '@bonafide/store-kit/storefront-api';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { respond, STORY_SEED, type StoryScenario } from '../stories/purchase-panel-fixtures.js';
import { PurchasePanel, type PurchasePanelClasses } from './index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STORE = {
  baseUrl: 'https://store.example',
  publishableKey: 'pk_test',
  showCustomerPrices: true,
};
const OLD: PurchasePanelClasses = {
  priceLabel: 'label',
  priceAmount: 'price',
  priceUnit: 'muted',
  retailPrice: 'struck',
  savingsNote: 'savings',
};
let scenario: StoryScenario;
let root: Root;
const customer = { lens: 'retail', visitor: 'customer', availability: 'open' } as const;

async function render(next: StoryScenario, classes = OLD) {
  scenario = next;
  const { slug } = STORY_SEED;
  await act(async () => {
    root.render(
      <PurchasePanel storefrontApi={STORE} slug={slug} cartSeed={STORY_SEED} classes={classes} />,
    );
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}
const texts = () =>
  [...document.querySelectorAll('span[class], p')].map(
    (each) => `${each.className}: ${each.textContent}`,
  );

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(STORE.baseUrl, '');
    if (path.startsWith('/purchase-context') && scenario.priceRead === 'waits') {
      return new Promise(() => {});
    }
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const answer = respond(scenario, { method: init?.method ?? 'GET', path, body });
    return Response.json(answer.body, { status: answer.status });
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  customerSessionStore.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a site that changes nothing', () => {
  it('29, 30: her price, retail and the promotion, and nothing crossed out', async () => {
    await render({ ...customer, ownPrice: 'withPromotion' });
    expect(texts()).toEqual([
      'label: YOUR PRICE',
      'price: $40',
      'muted: Retail price $48',
      'savings: Harvest sale: $8 off. You pay $32.',
    ]);
  });

  it('a visitor’s page has none of it', async () => {
    await render({ ...customer, visitor: 'anonymous' });
    expect(texts()).toEqual(['price: $52']);
  });

  it('a member’s promotion on retail is as it was', async () => {
    await render({ ...customer, visitor: 'member', memberPrice: true });
    expect(texts().slice(1)).toEqual([
      'label: YOUR PRICE',
      'price: $41.60',
      'struck: $52',
      'savings: You save $10.40 (20%)',
    ]);
  });

  it('the line keeps its height while the price loads, and is read out', async () => {
    await render({ ...customer, ownPrice: 'plain', priceRead: 'waits' });
    expect(texts()).toEqual(['price: Loading price\u00a0']);
  });

  it('36: a price that didn’t load says so, not in the price’s style, and Try again reads it', async () => {
    await render({ ...customer, ownPrice: 'plain', priceRead: 'fails' });
    const button = document.querySelector<HTMLButtonElement>('[role=status] button');
    expect(document.querySelector('[role=status]')?.textContent).toBe(
      "The price didn't load. Try again",
    );
    expect(document.querySelector('.price')).toBeNull();
    scenario = { ...scenario, priceRead: undefined };
    await act(async () => button?.click());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(texts()).toContain('price: $40');
  });
});

it('the new classes style the new lines', async () => {
  const classes = { ...OLD, retailBeside: 'beside', promotionLine: 'promotion' };
  await render({ ...customer, ownPrice: 'withPromotion' }, classes);
  expect(texts().slice(2)).toEqual([
    'beside: Retail price $48',
    'promotion: Harvest sale: $8 off. You pay $32.',
  ]);
});
