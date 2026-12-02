// Functional core: a site's pick of wines for a configured bundle, checked
// against the bundle's live choice groups and turned into the platform's
// `choices`. A site knows its wines by the CMS join key (the product slug); the
// platform knows candidates by variation id. Each pick is matched by slug and
// never substituted: a slug that is not offered, or offered twice, is refused
// with what went wrong, for the site to show.
import type {
  StorefrontChoiceGroup,
  StorefrontConfiguredBundlePurchase,
} from '../storefront-api/products.js';
import type { BundleChoice } from './cart-types.js';

/** One wine a site's page picked for a bundle: its product slug (the CMS join
 * key) and how many units of it. */
export interface BundlePick {
  productSlug: string;
  units: number;
}

/** Why a pick cannot be added as it stands. Group names are the platform's. */
export type BundleChoicesRefusal =
  /** Nothing was picked. */
  | { reason: 'no-picks' }
  /** A pick's units are not a whole number of at least 1. */
  | { reason: 'invalid-units'; productSlug: string; units: number }
  /** No candidate of this bundle has the slug (the wine is not offered, or no
   * longer is: the platform drops a withdrawn candidate from the read). */
  | { reason: 'slug-not-offered'; productSlug: string }
  /** More than one candidate has the slug (two sizes of one wine, or the wine
   * in two groups), so the pick does not say which. */
  | { reason: 'slug-ambiguous'; productSlug: string; candidateVariationIds: string[] }
  /** A group's units in all fall outside `minUnits`..`maxUnits`. */
  | {
      reason: 'units-out-of-range';
      groupId: string;
      groupName: string;
      units: number;
      minUnits: number;
      maxUnits: number;
    }
  /** One candidate's units exceed its group's `candidateCap`. */
  | {
      reason: 'candidate-cap-exceeded';
      groupId: string;
      groupName: string;
      productSlug: string;
      units: number;
      candidateCap: number;
    };

export type BundleChoicesResult =
  | {
      ok: true;
      /** What `ConfiguredBundleAddInput.choices` sends. */
      choices: BundleChoice[];
      /** `basePriceCents` plus each chosen candidate's upcharge × its units:
       * the price to show, and `ConfiguredBundleAddInput.expectedUnitPriceCents`. */
      expectedUnitPriceCents: number;
    }
  | { ok: false; refusal: BundleChoicesRefusal };

/** Match `picks` to the bundle's candidates by product slug and check them
 * against every group's rules. Picks of the same slug add up. Returns the
 * platform's `choices` and the unit price they make, or the first refusal. */
export function resolveBundleChoices(
  purchase: StorefrontConfiguredBundlePurchase,
  picks: readonly BundlePick[],
): BundleChoicesResult {
  if (picks.length === 0) return refuse({ reason: 'no-picks' });

  const unitsBySlug = new Map<string, number>();
  for (const pick of picks) {
    if (!Number.isInteger(pick.units) || pick.units < 1) {
      return refuse({ reason: 'invalid-units', productSlug: pick.productSlug, units: pick.units });
    }
    unitsBySlug.set(pick.productSlug, (unitsBySlug.get(pick.productSlug) ?? 0) + pick.units);
  }

  const unitsByGroup = new Map<string, number>();
  const choices: BundleChoice[] = [];
  let expectedUnitPriceCents = purchase.basePriceCents;

  for (const [productSlug, units] of unitsBySlug) {
    const matches = purchase.choiceGroups.flatMap((group) =>
      group.candidates
        .filter((candidate) => candidate.productSlug === productSlug)
        .map((candidate) => ({ group, candidate })),
    );
    const [match] = matches;
    if (!match) return refuse({ reason: 'slug-not-offered', productSlug });
    if (matches.length > 1) {
      return refuse({
        reason: 'slug-ambiguous',
        productSlug,
        candidateVariationIds: matches.map(({ candidate }) => candidate.candidateVariationId),
      });
    }

    const { group, candidate } = match;
    if (group.candidateCap !== null && units > group.candidateCap) {
      return refuse({
        reason: 'candidate-cap-exceeded',
        groupId: group.id,
        groupName: group.name,
        productSlug,
        units,
        candidateCap: group.candidateCap,
      });
    }
    unitsByGroup.set(group.id, (unitsByGroup.get(group.id) ?? 0) + units);
    choices.push({ candidateVariationId: candidate.candidateVariationId, units });
    expectedUnitPriceCents += candidate.upchargeCents * units;
  }

  // Every group, picked from or not: one that asks for at least one unit and
  // got none is as unsatisfied as one that got too few.
  for (const group of purchase.choiceGroups) {
    const units = unitsByGroup.get(group.id) ?? 0;
    if (units < group.minUnits || units > group.maxUnits) return refuse(outOfRange(group, units));
  }

  return { ok: true, choices, expectedUnitPriceCents };
}

function outOfRange(group: StorefrontChoiceGroup, units: number): BundleChoicesRefusal {
  return {
    reason: 'units-out-of-range',
    groupId: group.id,
    groupName: group.name,
    units,
    minUnits: group.minUnits,
    maxUnits: group.maxUnits,
  };
}

function refuse(refusal: BundleChoicesRefusal): BundleChoicesResult {
  return { ok: false, refusal };
}
