// @vitest-environment happy-dom
import type { CustomerPriceResult } from '@bonafide/store-kit/react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerPrice, type CustomerPriceProps } from './index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const retry = vi.fn();
const classes = {
  root: 'root',
  label: 'label',
  amount: 'amount',
  retail: 'retail',
  failed: 'failed',
  retry: 'retry',
};

function render(shown: CustomerPriceResult['shown'], props: Partial<CustomerPriceProps> = {}) {
  act(() =>
    root.render(
      <CustomerPrice price={{ shown, retry }} classes={classes} {...props}>
        <b>$48.00 a bottle</b>
      </CustomerPrice>,
    ),
  );
  return [...document.querySelectorAll('[class]')]
    .slice(1)
    .map((each) => `${each.className}: ${each.textContent}`);
}

beforeEach(() => {
  retry.mockClear();
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

describe('CustomerPrice', () => {
  const own = {
    kind: 'own',
    cents: 4000,
    retailCents: 4800,
    isFrom: false,
    price: '$40',
    retailNote: 'Retail price $48',
  } as const;

  it('28, 38: shows the site’s own price where there is nothing to say', () => {
    expect(render(undefined)).toEqual([]);
    expect(document.querySelector('.root')?.innerHTML).toBe('<b>$48.00 a bottle</b>');
  });

  it('29, 39, 40: her price with retail beside it, nothing crossed out', () => {
    expect(render(own)).toEqual(['label: Your price', 'amount: $40', 'retail: Retail price $48']);
    expect(document.body.textContent).toBe('Your price $40 Retail price $48');
    expect(document.querySelector('s, del')).toBeNull();
  });

  it('a wine without a price of her own is one amount', () => {
    expect(render({ kind: 'retail', cents: 3600, isFrom: true, price: 'from $36' })).toEqual([
      'amount: from $36',
    ]);
  });

  it('an empty line while it loads, read out as such', () => {
    expect(render({ kind: 'loading' })).toEqual(['amount: Loading price\u00a0']);
  });

  it('36: the sentence, with Try again or, under a message above the list, without', () => {
    expect(render({ kind: 'failed' })).toEqual([
      "failed: The price didn't load. Try again",
      'retry: Try again',
    ]);
    act(() => document.querySelector('button')?.click());
    expect(retry).toHaveBeenCalledOnce();
    expect(render({ kind: 'failed' }, { hideRetry: true })).toEqual([
      "failed: The price didn't load.",
    ]);
  });
});
