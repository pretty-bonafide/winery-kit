// Functional core: a configured bundle's picker, one choice group at a time.
// A page keeps the shopper's picks (`BundlePick[]`, by product slug) and asks
// these what the group allows next: can this wine take one more unit, how many
// can it have, is the pick complete. The rules are the group's own numbers
// (`minUnits`, `maxUnits`, `candidateCap`), from the product read or from the
// CMS copy of them; `resolveBundleChoices` still checks the picks against the
// live bundle when they are added.
import type { StorefrontChoiceGroup } from '../storefront-api/products.js';
import type { BundlePick } from './bundle-choices.js';

/** One choice group's limits: between `minUnits` and `maxUnits` units in all,
 * at most `candidateCap` of any one wine (`null`: no cap). */
export type BundleGroupRules = Pick<
  StorefrontChoiceGroup,
  'minUnits' | 'maxUnits' | 'candidateCap'
>;

function totalUnits(picks: readonly BundlePick[]): number {
  return picks.reduce((total, pick) => total + pick.units, 0);
}

function unitsOf(picks: readonly BundlePick[], productSlug: string): number {
  return picks.reduce(
    (total, pick) => (pick.productSlug === productSlug ? total + pick.units : total),
    0,
  );
}

function capOf(rules: BundleGroupRules): number {
  return rules.candidateCap ?? Number.POSITIVE_INFINITY;
}

/** The most units `productSlug` can have with the group's other picks as they
 * are: its own units plus the free ones, within the group's per-wine cap. */
export function maxBundleUnitsFor(
  rules: BundleGroupRules,
  picks: readonly BundlePick[],
  productSlug: string,
): number {
  const own = unitsOf(picks, productSlug);
  return Math.max(0, Math.min(own + rules.maxUnits - totalUnits(picks), capOf(rules)));
}

/** Whether one more unit of `productSlug` fits: the group has a free unit and
 * the wine is under the per-wine cap. */
export function canAddBundleUnit(
  rules: BundleGroupRules,
  picks: readonly BundlePick[],
  productSlug: string,
): boolean {
  return unitsOf(picks, productSlug) < maxBundleUnitsFor(rules, picks, productSlug);
}

/** Whether the picks can be added as they stand: `minUnits` to `maxUnits`
 * units in all, every pick a whole number of at least 1, no wine over the cap. */
export function isBundlePickComplete(
  rules: BundleGroupRules,
  picks: readonly BundlePick[],
): boolean {
  if (picks.some((pick) => !Number.isInteger(pick.units) || pick.units < 1)) return false;
  const total = totalUnits(picks);
  if (total < rules.minUnits || total > rules.maxUnits) return false;
  return picks.every((pick) => unitsOf(picks, pick.productSlug) <= capOf(rules));
}
