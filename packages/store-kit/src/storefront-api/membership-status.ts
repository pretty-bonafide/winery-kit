// Functional core: a club membership's status, as the Storefront API sends it
// (`memberships[].status` on POST /purchase-context and GET /memberships), and
// what it grants on the site. Pure and free of I/O, so a test that mocks the
// customer-context client still gets the real rules.

/** A membership status the kit knows. The platform sends `active`,
 * `skipping_release` and `on_hold`; `paused` and `hold_manual` are what a store
 * on an older platform build sends, and are still read as themselves. */
export type KnownMembershipStatus =
  | 'active'
  | 'skipping_release'
  | 'on_hold'
  | 'paused'
  | 'hold_manual';

/** A membership's status: one the kit knows, or `unrecognized` for one it does
 * not (the platform's own word is then `platformStatus`). */
export type MembershipStatus = KnownMembershipStatus | 'unrecognized';

const KNOWN_MEMBERSHIP_STATUSES: ReadonlySet<string> = new Set<KnownMembershipStatus>([
  'active',
  'skipping_release',
  'on_hold',
  'paused',
  'hold_manual',
]);

/** A wire membership status as the kit's: a known one as itself, any other as
 * `unrecognized` with the platform's word beside it. Never guessed into a known
 * one, so an unknown status grants nothing `active` does. */
export function membershipStatusOf(status: string): {
  status: MembershipStatus;
  platformStatus?: string;
} {
  return KNOWN_MEMBERSHIP_STATUSES.has(status)
    ? { status: status as KnownMembershipStatus }
    : { status: 'unrecognized', platformStatus: status };
}

/** Whether a membership makes the shopper a member on this site: the signed-in
 * badge, the allocation lens's members-only gate, and no club upsell. Every
 * status the kit knows does (`active`, `skipping_release`, `on_hold`, and an
 * older build's `paused` / `hold_manual`): a member skipping a release or on
 * hold is still in the club. Only `unrecognized` grants nothing. What a member
 * may buy, and at what price, is the store's answer in the same read
 * (`availability`, `pricing`), never this. */
export function isRecognizedMembership(membership: { status: MembershipStatus }): boolean {
  return membership.status !== 'unrecognized';
}
