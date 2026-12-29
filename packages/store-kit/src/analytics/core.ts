// Pure core of the top-of-funnel analytics module: config resolution and the
// fixed event schema. No SDK, no globals — the shell (tracker.ts / client.ts)
// reads storage and talks to Amplitude.
import { classifyChannel } from '../utm/channel.js';
import { type Acquisition, UTM_KEYS } from '../utm/core.js';
import { normalizeReferrerDomain } from '../utm/referrer.js';

export type AmplitudeServerZone = 'US' | 'EU';

export interface InitAnalyticsOptions {
  /** The winery's own Amplitude browser API key (one project per winery).
   * Omit it (undefined) to run without analytics; an empty string is a
   * misconfiguration and throws. */
  apiKey?: string;
  /** Stable site id reported on every event, e.g. `paco`. */
  site: string;
  /** Default: `US`. */
  serverZone?: AmplitudeServerZone;
  /** Where the SDK posts events: an absolute `https://` URL, or a same-origin
   * path such as `/api/e` (a site endpoint that calls `forwardToAmplitude` from
   * `/analytics-proxy`). Omit it for Amplitude's own endpoint. */
  serverUrl?: string;
}

export type AnalyticsConfig =
  | { enabled: false }
  | {
      enabled: true;
      apiKey: string;
      site: string;
      serverZone: AmplitudeServerZone;
      /** Set only when the site chose an endpoint. A path is resolved against the
       * page's origin by the shell. */
      serverUrl?: string;
    };

/**
 * Analytics is optional config: an absent key is a deliberate "off". A key or
 * site that is present but blank, or an unknown server zone, is a provisioning
 * mistake and throws naming the option (RULES.md §5).
 */
export function resolveAnalyticsConfig(options: InitAnalyticsOptions): AnalyticsConfig {
  const site = options.site?.trim();
  if (!site) throw new Error('initAnalytics: `site` is required and must be non-empty.');

  const serverZone = options.serverZone ?? 'US';
  if (serverZone !== 'US' && serverZone !== 'EU') {
    throw new Error(`initAnalytics: unknown \`serverZone\` "${serverZone}" (expected US or EU).`);
  }

  const serverUrl = options.serverUrl?.trim();
  if (serverUrl !== undefined && !isServerUrl(serverUrl)) {
    throw new Error(
      `initAnalytics: \`serverUrl\` "${options.serverUrl}" must be an absolute https:// URL or a same-origin path starting with "/".`,
    );
  }

  if (options.apiKey === undefined) return { enabled: false };

  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new Error(
      'initAnalytics: `apiKey` is an empty string — set PUBLIC_AMPLITUDE_API_KEY or omit it to disable analytics.',
    );
  }

  return serverUrl === undefined
    ? { enabled: true, apiKey, site, serverZone }
    : { enabled: true, apiKey, site, serverZone, serverUrl };
}

// Resolving against a placeholder origin tells a same-origin path ("/api/e")
// from one the browser would send elsewhere ("//host", "/\host").
const PLACEHOLDER_ORIGIN = 'https://origin.invalid';

function isServerUrl(value: string): boolean {
  try {
    if (value.startsWith('/'))
      return new URL(value, PLACEHOLDER_ORIGIN).origin === PLACEHOLDER_ORIGIN;
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export type AnalyticsEventType =
  | 'page_viewed'
  | 'product_viewed'
  | 'product_added_to_cart'
  | 'checkout_started'
  | 'store_link_clicked';

export type AnalyticsEventProperties = Record<string, string | number>;

export interface AnalyticsEvent {
  eventType: AnalyticsEventType;
  eventProperties: AnalyticsEventProperties;
}

export interface PageViewedInput {
  type: 'page_viewed';
  path: string;
}

/** Where the visitor saw the wine: its own page (the PDP purchase panel) or a
 * card in a list (shop, collection). */
export type ProductViewSurface = 'page' | 'card';

export interface ProductViewedInput {
  type: 'product_viewed';
  surface: ProductViewSurface;
  productSlug: string;
  productName?: string;
  priceCents?: number;
}

export interface ProductAddedToCartInput {
  type: 'product_added_to_cart';
  productSlug: string;
  productName?: string;
  priceCents?: number;
  quantity: number;
}

export interface CheckoutStartedInput {
  type: 'checkout_started';
  cartItemCount: number;
  /** Left out while an amount in the cart isn't known. */
  cartSubtotalCents?: number;
}

/** What a store link opens, from its `data-store-destination` attribute. */
export type StoreDestination =
  | 'club_join'
  | 'shop'
  | 'account'
  | 'reservation'
  | 'gift_card'
  | 'other';

export const STORE_DESTINATIONS: readonly StoreDestination[] = [
  'club_join',
  'shop',
  'account',
  'reservation',
  'gift_card',
  'other',
];

export interface StoreLinkClickedInput {
  type: 'store_link_clicked';
  destination: StoreDestination;
  /** The store URL's path (its query and hash are dropped). */
  linkPath: string;
  /** The current page's path. */
  path: string;
}

export type AnalyticsEventInput =
  | PageViewedInput
  | ProductViewedInput
  | ProductAddedToCartInput
  | CheckoutStartedInput
  | StoreLinkClickedInput;

/**
 * Events tracked right before the page navigates away to the store. The
 * tracker sends these at once (a keepalive request) instead of waiting for the
 * SDK's batch interval, which the navigation would cut short.
 */
export function isPageExitEvent(eventType: AnalyticsEventType): boolean {
  return eventType === 'checkout_started' || eventType === 'store_link_clicked';
}

export function isStoreDestination(value: unknown): value is StoreDestination {
  return STORE_DESTINATIONS.includes(value as StoreDestination);
}

export interface AnalyticsContext {
  site: string;
  /** The visitor's stored last-touch acquisition, reported unchanged (RULES.md §3). */
  acquisition: Acquisition;
}

/**
 * Builds the Amplitude event for one input, or null when the input can't
 * describe a real event (no product slug, an unknown view surface or store
 * destination, a non-positive quantity, a path that isn't one). Optional fields that don't validate (a fractional price, a blank
 * name) are left off rather than sinking the event. Money stays in cents.
 */
export function buildAnalyticsEvent(
  input: AnalyticsEventInput,
  context: AnalyticsContext,
): AnalyticsEvent | null {
  const properties = buildEventProperties(input);
  if (!properties) return null;

  return {
    eventType: input.type,
    eventProperties: {
      site: context.site,
      ...acquisitionProperties(context.acquisition),
      ...properties,
    },
  };
}

function buildEventProperties(input: AnalyticsEventInput): AnalyticsEventProperties | null {
  switch (input.type) {
    case 'page_viewed': {
      const path = normalizePath(input.path);
      return path ? { path } : null;
    }
    case 'product_viewed': {
      const product = productProperties(input);
      if (!product || !isProductViewSurface(input.surface)) return null;
      return { ...product, surface: input.surface };
    }
    case 'product_added_to_cart': {
      const product = productProperties(input);
      if (!product || !isPositiveInteger(input.quantity)) return null;
      return { ...product, quantity: input.quantity };
    }
    case 'checkout_started':
      if (!isCount(input.cartItemCount)) return null;
      if (input.cartSubtotalCents === undefined) return { cart_item_count: input.cartItemCount };
      if (!isCount(input.cartSubtotalCents)) return null;
      return {
        cart_item_count: input.cartItemCount,
        cart_subtotal_cents: input.cartSubtotalCents,
      };
    case 'store_link_clicked': {
      const linkPath = normalizePath(input.linkPath);
      const path = normalizePath(input.path);
      if (!isStoreDestination(input.destination) || !linkPath || !path) return null;
      return { destination: input.destination, link_path: linkPath, path };
    }
  }
}

function productProperties(input: {
  productSlug: string;
  productName?: string;
  priceCents?: number;
}): AnalyticsEventProperties | null {
  const slug = input.productSlug?.trim();
  if (!slug) return null;

  const properties: AnalyticsEventProperties = { product_slug: slug };
  const name = input.productName?.trim();
  if (name) properties.product_name = name;
  if (input.priceCents !== undefined && isCount(input.priceCents)) {
    properties.price_cents = input.priceCents;
  }
  return properties;
}

/** Path only: the query string (which carries UTMs) and hash are dropped — the
 * acquisition is reported once, as the `utm_*`, `referrer_domain` and `channel`
 * properties. */
function normalizePath(raw: string): string | null {
  const path = raw?.trim().split(/[?#]/, 1)[0];
  return path?.startsWith('/') ? path : null;
}

/** `utm_*`, `referrer_domain` (without `www.`), `click_id_type` and
 * `landing_path` when known, and the `channel` always. */
function acquisitionProperties(acquisition: Acquisition): AnalyticsEventProperties {
  const properties: AnalyticsEventProperties = {};
  for (const key of UTM_KEYS) {
    const value = acquisition.utm?.[key];
    if (value) properties[`utm_${key}`] = value;
  }
  const referrerDomain = acquisition.referrerDomain
    ? normalizeReferrerDomain(acquisition.referrerDomain)
    : null;
  if (referrerDomain) properties.referrer_domain = referrerDomain;
  if (acquisition.clickId) properties.click_id_type = acquisition.clickId;
  if (acquisition.landingPath) properties.landing_path = acquisition.landingPath;
  properties.channel = classifyChannel(acquisition);
  return properties;
}

function isProductViewSurface(value: string): value is ProductViewSurface {
  return value === 'page' || value === 'card';
}

function isCount(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}
