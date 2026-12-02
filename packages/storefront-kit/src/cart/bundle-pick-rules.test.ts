import { describe, expect, it } from 'vitest';
import type { BundlePick } from './bundle-choices';
import { canAddBundleUnit, isBundlePickComplete, maxBundleUnitsFor } from './bundle-pick-rules';

// Paco's Pick a Pair: two units, any wine for one or both (no per-wine cap).
const PAIR = { minUnits: 2, maxUnits: 2, candidateCap: null };
// A mixed six with at most two of any wine.
const SIX = { minUnits: 6, maxUnits: 6, candidateCap: 2 };
// Three to six bottles.
const RANGE = { minUnits: 3, maxUnits: 6, candidateCap: null };

const pick = (productSlug: string, units: number): BundlePick => ({ productSlug, units });

describe('canAddBundleUnit', () => {
  it('takes units until the group is full', () => {
    expect(canAddBundleUnit(PAIR, [], 'hermosillo')).toBe(true);
    expect(canAddBundleUnit(PAIR, [pick('hermosillo', 1)], 'hermosillo')).toBe(true);
    expect(canAddBundleUnit(PAIR, [pick('hermosillo', 1)], 'ranks')).toBe(true);
    expect(canAddBundleUnit(PAIR, [pick('hermosillo', 2)], 'ranks')).toBe(false);
    expect(canAddBundleUnit(PAIR, [pick('hermosillo', 1), pick('ranks', 1)], 'ranks')).toBe(false);
  });

  it("stops a wine at the group's cap while others still fit", () => {
    const picks = [pick('red', 2), pick('white', 1)];
    expect(canAddBundleUnit(SIX, picks, 'red')).toBe(false);
    expect(canAddBundleUnit(SIX, picks, 'white')).toBe(true);
    expect(canAddBundleUnit(SIX, picks, 'rose')).toBe(true);
  });
});

describe('maxBundleUnitsFor', () => {
  it("is a wine's own units plus the free ones, within the cap", () => {
    expect(maxBundleUnitsFor(PAIR, [], 'hermosillo')).toBe(2);
    expect(maxBundleUnitsFor(PAIR, [pick('ranks', 1)], 'hermosillo')).toBe(1);
    expect(maxBundleUnitsFor(PAIR, [pick('ranks', 1)], 'ranks')).toBe(2);
    expect(maxBundleUnitsFor(SIX, [pick('red', 1)], 'red')).toBe(2);
    expect(
      maxBundleUnitsFor(SIX, [pick('red', 2), pick('white', 2), pick('rose', 2)], 'gris'),
    ).toBe(0);
  });

  it('adds up picks of one wine', () => {
    expect(maxBundleUnitsFor(RANGE, [pick('red', 1), pick('red', 2)], 'red')).toBe(6);
  });
});

describe('isBundlePickComplete', () => {
  it('is complete with min to max units in all', () => {
    expect(isBundlePickComplete(PAIR, [])).toBe(false);
    expect(isBundlePickComplete(PAIR, [pick('hermosillo', 1)])).toBe(false);
    expect(isBundlePickComplete(PAIR, [pick('hermosillo', 2)])).toBe(true);
    expect(isBundlePickComplete(PAIR, [pick('hermosillo', 1), pick('ranks', 1)])).toBe(true);
    expect(isBundlePickComplete(PAIR, [pick('hermosillo', 2), pick('ranks', 1)])).toBe(false);
    expect(isBundlePickComplete(RANGE, [pick('red', 3)])).toBe(true);
    expect(isBundlePickComplete(RANGE, [pick('red', 4), pick('white', 2)])).toBe(true);
  });

  it('is not complete with a wine over the cap', () => {
    expect(isBundlePickComplete(SIX, [pick('red', 2), pick('white', 2), pick('rose', 2)])).toBe(
      true,
    );
    expect(isBundlePickComplete(SIX, [pick('red', 3), pick('white', 3)])).toBe(false);
    expect(isBundlePickComplete(SIX, [pick('red', 2), pick('red', 1), pick('white', 3)])).toBe(
      false,
    );
  });

  it('is not complete with a pick that is not a whole unit', () => {
    expect(isBundlePickComplete(PAIR, [pick('hermosillo', 1.5), pick('ranks', 0.5)])).toBe(false);
    expect(isBundlePickComplete(PAIR, [pick('hermosillo', 2), pick('ranks', 0)])).toBe(false);
  });
});
