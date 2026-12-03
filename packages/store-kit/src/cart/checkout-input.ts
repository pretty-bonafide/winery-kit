// Functional core: what the cart store hands `CartAdapter.createCheckout` for
// the visitor's stored touch, and the `POST /checkout/session` body the
// Storefront API adapter makes of it. Internal: not re-exported from the
// `/cart` barrel (`checkoutAttributionOf` in `/utm` is the public piece).
import { type CheckoutAttribution, checkoutAttributionOf } from '../utm/checkout-attribution.js';
import type { Acquisition } from '../utm/core.js';
import type { CreateCheckoutInput } from './cart-types.js';

/** The checkout input for a stored touch: the whole touch (`acquisition`), and
 * its UTMs as `utm` too, for adapters written before 0.15.0 that read only
 * that. Undefined when nothing is stored, as before. */
export function checkoutInputOf(acquisition: Acquisition): CreateCheckoutInput | undefined {
  const { utm, referrerDomain, clickId, landingPath } = acquisition;
  if (!utm && !referrerDomain && !clickId && !landingPath) return undefined;
  return { ...(utm ? { utm } : {}), acquisition };
}

/** `POST /checkout/session`'s body: the touch as `attribution`
 * (`checkoutAttributionOf`), or `{}` when there is none. A caller that hands
 * only `utm` (written before 0.15.0) has its UTMs recorded the same way. The
 * platform ignores the `utm` key older kits sent, so it is never sent.
 * `firstTouchFallback` is left to the platform: the kit stores the last touch,
 * not the shopper's first. */
export function checkoutSessionBodyOf(input?: CreateCheckoutInput): {
  attribution?: CheckoutAttribution;
} {
  const acquisition = input?.acquisition ?? { utm: input?.utm ?? null, referrerDomain: null };
  const attribution = checkoutAttributionOf(acquisition);
  return attribution ? { attribution } : {};
}
