import { describe, expect, it } from 'vitest';
import {
  decidePromotionQuote,
  type PromotionQuoteFacts,
  withoutQuotedSavings,
} from './promotion-quote';

const READY: PromotionQuoteFacts = {
  canQuote: true,
  isSidebarOpen: true,
  lineCount: 2,
  hasPromotions: false,
  outboxIdle: true,
  cartGeneration: 3,
  quotedGeneration: null,
};

describe('decidePromotionQuote', () => {
  it('quotes an open, settled cart with lines that has not been quoted', () => {
    expect(decidePromotionQuote(READY)).toBe('quote');
    expect(decidePromotionQuote({ ...READY, quotedGeneration: 2 })).toBe('quote');
  });

  it('skips when the adapter cannot quote', () => {
    expect(decidePromotionQuote({ ...READY, canQuote: false })).toBe('skip');
    expect(
      decidePromotionQuote({ ...READY, canQuote: false, lineCount: 0, hasPromotions: true }),
    ).toBe('skip');
  });

  it('never quotes an empty cart, and clears promotions it still shows', () => {
    expect(decidePromotionQuote({ ...READY, lineCount: 0 })).toBe('skip');
    expect(decidePromotionQuote({ ...READY, lineCount: 0, hasPromotions: true })).toBe('clear');
    expect(
      decidePromotionQuote({ ...READY, lineCount: 0, hasPromotions: true, isSidebarOpen: false }),
    ).toBe('clear');
  });

  it('never quotes while the sheet is closed, and drops promotions from an older cart', () => {
    const closed = { ...READY, isSidebarOpen: false };
    expect(decidePromotionQuote(closed)).toBe('skip');
    expect(decidePromotionQuote({ ...closed, hasPromotions: true, quotedGeneration: 3 })).toBe(
      'skip',
    );
    expect(decidePromotionQuote({ ...closed, hasPromotions: true, quotedGeneration: 2 })).toBe(
      'clear',
    );
  });

  it('waits for local writes to settle', () => {
    expect(decidePromotionQuote({ ...READY, outboxIdle: false })).toBe('skip');
  });

  it('skips when the displayed promotions already match this cart', () => {
    expect(decidePromotionQuote({ ...READY, quotedGeneration: 3 })).toBe('skip');
  });
});

describe('withoutQuotedSavings', () => {
  it('drops each amount and keeps names and nudges', () => {
    const nudge = {
      id: 'ship',
      title: 'Free shipping',
      applied: false,
      nudge: 'Add $20 more',
      progress: 0.6,
    };
    const applied = { id: 'six', title: '$6 off six bottles', applied: true };

    expect(withoutQuotedSavings([nudge, { ...applied, savings: 600 }])).toEqual([nudge, applied]);
  });

  it('returns the same list when no promotion carries an amount', () => {
    const promotions = [{ id: 'ship', title: 'Free shipping', applied: true }];

    expect(withoutQuotedSavings(promotions)).toBe(promotions);
  });
});
