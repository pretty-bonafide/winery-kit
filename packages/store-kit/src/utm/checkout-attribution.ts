// Functional core: the stored last touch as the `attribution` that
// `POST /checkout/session` records on the order (where the shopper came from).
// Only what the kit stores is sent; a field it does not know is left out,
// never guessed.
import type { Acquisition, UtmKey } from './core.js';

/** `POST /checkout/session`'s `attribution`, as far as the kit can fill it.
 * The platform also takes `referrerUrl`, `gclid`, `fbclid`, `msclkid`,
 * `ttclid` and `shortCodeId`; the kit stores none of them (the referrer's
 * hostname only, an ad click's network but never its ID, no short code), so it
 * never sends them. */
export interface CheckoutAttribution {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmTerm?: string;
  utmContent?: string;
  /** The external referrer's hostname, without a leading `www.`. */
  referrerDomain?: string;
  /** The path (no query or hash) of the page the touch landed on. */
  landingPage?: string;
}

const UTM_FIELDS: ReadonlyArray<readonly [UtmKey, keyof CheckoutAttribution]> = [
  ['source', 'utmSource'],
  ['medium', 'utmMedium'],
  ['campaign', 'utmCampaign'],
  ['term', 'utmTerm'],
  ['content', 'utmContent'],
];

/** The checkout's `attribution` for a touch: its UTMs, referrer hostname and
 * landing path, each only when known. Null when the touch carries none of
 * them (no touch): checkout then sends no `attribution`. */
export function checkoutAttributionOf(acquisition: Acquisition): CheckoutAttribution | null {
  const attribution: CheckoutAttribution = {};
  for (const [key, field] of UTM_FIELDS) {
    const value = acquisition.utm?.[key];
    if (value) attribution[field] = value;
  }
  if (acquisition.referrerDomain) attribution.referrerDomain = acquisition.referrerDomain;
  if (acquisition.landingPath) attribution.landingPage = acquisition.landingPath;
  return Object.keys(attribution).length > 0 ? attribution : null;
}
