// Island controller for the PDP purchase panel — all data wiring (product read,
// session, purchase context, cart store, format selection, add-to-cart) with
// zero presentation. Sites render the returned view with their own markup; the
// state resolution itself lives in pdp/purchase-panel-state.ts.
//
// The product itself is fetched client-side from the CMS join key (`slug`) +
// public config — the server hands the island only CMS data (RULES.md Rule 1:
// no storefront reads during SSR). Until that read resolves the panel sits in
// its pending state (`isProductPending`): CMS price visible, CTA disabled — the
// same shape as the SSR/pre-hydration markup, so first paint never flips to
// UNAVAILABLE before the product lands.
//
// Who is signed in comes from the page's ONE shared session read
// (storefront-api/customer-session-store.ts): the store holds the sign-in in
// HttpOnly cookies and the panel's requests carry them. A panel given neither
// `session` nor `customerContextApi` follows that read exactly as it would a
// site-supplied `session` (a failed read, `unknown`, counts as signed out). It
// shows the public price at once, unless the site shows customers their own prices
// (`showCustomerPrices`): then no amount before that read has answered. After it a
// visitor, and a customer of a winery without custom prices, see what they always
// did; where the winery has them the price waits for this customer's own, and a
// read that failed says so (`priceReadOf`). One time limit covers the whole wait.
// A 0.7.x site that passes either prop still holds its own session: the panel
// then behaves exactly as 0.7.2 did and never reads the store's session.
//
// 0.7.1's lens behavior, kept for a 0.7.x site that passes
// `customerContextApi` without `session`:
// - retail: purchase-context fetches fire immediately (anonymous credentialed
//   reads degrade to null and the panel renders the public retail state).
// - allocation: the storefront session is read first; purchase context is only
//   fetched for authenticated visitors, and every failure fails closed into
//   the members-only state (logged — a member seeing JOIN THE WAITING LIST
//   reads as a lapsed membership, support needs the breadcrumb).
import { useEffect, useMemo, useRef, useState } from 'react';
import { cartStore } from '../cart/cart-store.js';
import type { AddToCartInput } from '../cart/cart-types.js';
import { toCartErrorPayload } from '../cart/cart-types.js';
import type {
  AlternativeCandidate,
  AlternativeSuggestion,
  CartProductSeed,
  ClubUpsell,
  PurchaseLens,
  PurchasePanelView,
  ResolvedCartProduct,
} from '../pdp/purchase-panel-state.js';
import {
  buildPurchasePanelView,
  buildSelectedCartInput,
  resolveCartProduct,
  resolveVariationForOptionValue,
} from '../pdp/purchase-panel-state.js';
import { answerForCustomer } from '../storefront-api/answer-for-customer.js';
import { createStorefrontAuthClient } from '../storefront-api/auth.js';
import type { StorefrontApiConfig } from '../storefront-api/config.js';
import type {
  CustomerMembership,
  CustomerPurchaseContext,
  QuantityLimit,
  VariationAvailability,
  VariationPricing,
} from '../storefront-api/customer-context.js';
import { createCustomerContextClient } from '../storefront-api/customer-context.js';
import { customerSessionStore } from '../storefront-api/customer-session-store.js';
import { hasPageSignedOut, onPageSignedOut } from '../storefront-api/page-sign-out.js';
import type { StorefrontProductVariation, StorefrontPurchase } from '../storefront-api/products.js';
import { fetchStorefrontProductBySlug } from '../storefront-api/products.js';
import { notePanelHasSiteSession } from './legacy-session-warning.js';
import { priceReadOf, useShowsCustomerPrices } from './price-read.js';
import { panelProductView } from './product-view.js';
import { useCartStore } from './use-cart-store.js';
import { useCustomerSession } from './use-customer-session.js';
import { useProductView } from './use-product-view.js';
import { usePurchaseAction } from './use-purchase-action.js';

const DEFAULT_ADD_LABELS = {
  add: 'ADD TO CART',
  adding: 'ADDING',
  added: 'ADDED',
  retry: 'TRY AGAIN',
  unavailable: 'UNAVAILABLE',
};

export type PurchasePanelAddLabels = typeof DEFAULT_ADD_LABELS;

/** The visitor's session as the SITE knows it. 0.7.x sites only: supplied by a
 * site that still holds its own session (a code-exchange session in the site's
 * cookie), which the store's session endpoint cannot see. A site on the store's
 * sign-in omits it and the panel follows the page's shared session read.
 * `pending` until the site's read ends.
 *
 * The contract, three lines:
 *  1. it SETTLES: a status that goes `pending` -> `anonymous` | `authenticated`
 *     once (a session read that fails is `anonymous`; the kit has no timeout, so
 *     a `pending` that never resolves keeps the buy button pending and never reads);
 *  2. it is supplied from the first render or never;
 *  3. it settles ONCE per mounted panel. A site whose visitor can change without
 *     a document load remounts the panel (a React `key` on the visitor). The panel
 *     freezes the first settled status; if the supplied status changes after
 *     that, it does not recover and logs one `console.error` naming this contract. */
export interface PurchasePanelSession {
  status: 'pending' | 'anonymous' | 'authenticated';
}

export interface UsePurchasePanelOptions {
  /** Present only when the public storefront API is configured — gates the
   * client-side product read, the session read, and the credentialed
   * purchase-context fetch. */
  storefrontApi?: StorefrontApiConfig;
  /** CMS join key — the storefront product slug the island fetches the product,
   * variations, and live pricing from after hydration. */
  slug?: string;
  /** CMS-owned cart-line display seed (title, image, editorial price). Merged
   * with the client-fetched product into the add-to-cart input. */
  cartSeed: CartProductSeed;
  fallbackPriceLabel?: string;
  unitNoun?: string;
  /** Default: retail. */
  lens?: PurchaseLens;
  /** Where the members-only / not-allocated CTA sends the visitor. The
   * allocation lens defaults it; the retail lens shows the CTA only when set. */
  waitingListHref?: string;
  /** Where the members-only state's SIGN IN action goes. Offered only once the
   * visitor is known `anonymous` (never while `pending`, never to a signed-in
   * visitor). Omitted on a panel that follows the shared session read, it is
   * the store's sign-in returning to the current page
   * (`customerSessionStore.createSignInUrl()`). A 0.7.x panel (given `session`
   * or `customerContextApi`) has no default: it offers SIGN IN only with
   * `session` and this href, as 0.7.2 did. */
  signInHref?: string;
  /** 0.7.x sites only. Base for the credentialed purchase-context read — the
   * site's same-origin proxy, which attaches the customer token the site holds.
   * Supplying it says the site holds its own session: the panel does not read
   * the store's session and behaves exactly as 0.7.2 did. Omitted →
   * `storefrontApi`: the read goes to the store, carrying its sign-in cookies. */
  customerContextApi?: StorefrontApiConfig;
  /** 0.7.x sites only: the visitor's session, from a site that still holds its
   * own. OMITTED, with no `customerContextApi` either (every site on the
   * store's sign-in), the panel follows the page's shared session read
   * (`useCustomerSession`) on both lenses, exactly as if the site supplied it:
   * `unknown` (a failed read) counts as `anonymous`. A 0.7.x site that passes
   * `customerContextApi` without `session` keeps 0.7.1's behaviour: a retail
   * denial stays `unavailable`, no sign-in action, the allocation lens reads
   * its own platform session. When PROVIDED
   * (see `PurchasePanelSession` for the contract: it settles, from the first
   * render, once per mounted panel — remount with a React `key` on the visitor):
   *  - it is the only source of "signed in" on both lenses (the allocation
   *    lens's direct platform session read is skipped), and a retail denial
   *    becomes `members-only` / `not-allocated` once the status has settled;
   *  - nothing visitor-scoped is read before it settles: the purchase-context
   *    read waits until it is not `pending`, and the buy button stays pending
   *    until the session AND the first read have settled (a failed or rejected
   *    read then fails open). */
  session?: PurchasePanelSession;
  /** Club-discount marketing facts (site/CMS-supplied, pre-formatted), shown
   * to non-members on purchasable PDPs. Omit when the brand runs no club
   * discounts — the panel renders nothing for it. */
  clubUpsell?: ClubUpsell;
  /** Affirmative offer-level entitlement gate — site/CMS-supplied until the
   * public availability API lands. Only `true` asserts the restricted state. */
  restricted?: boolean;
  /** Public per-customer cap (offer-level fact) — the scarcity cap row. */
  publicQuantityLimit?: number;
  /** Per-offer request cap (`maxWishlist`) — the by-request cap row. */
  requestCap?: number;
  /** REQUEST TO PURCHASE destination until the purchase-request API ships. */
  requestHref?: string;
  /** Recovery suggestions (ranked, CMS-sourced) for when this wine can't be
   * purchased. When commerce is configured and this wine is unsellable, the
   * island verifies candidates client-side and surfaces the first that resolves
   * to a sellable product as `alternative` — so the CTA never points at another
   * dead PDP. Unconfigured (mock) commerce passes the top candidate through. */
  alternativeCandidates?: AlternativeCandidate[];
  labels?: Partial<PurchasePanelAddLabels>;
}

export interface UsePurchasePanelResult {
  view: PurchasePanelView;
  /** `false` until the visitor is known to be signed in: while the allocation
   * lens's own read (or the site's `session`) is pending it is `false`, not
   * "unknown" — a site that supplies `session` already holds its status. */
  isAuthenticated: boolean;
  /** False during SSR and the first client render, true after the island
   * mounts. The CTA stays disabled until this flips, so a not-yet-hydrated (or
   * failed-to-hydrate) panel never renders an enabled-looking button that does
   * nothing on click. */
  isHydrated: boolean;
  /** True until the client-side product read resolves (mock mode resolves
   * synchronously on mount). The CTA stays disabled and labelled with the
   * add label — never UNAVAILABLE — while pending. */
  isProductPending: boolean;
  isAdding: boolean;
  isMutating: boolean;
  /** Sign out was pressed and not answered yet: turn the quantity controls off. */
  isSigningOut: boolean;
  addInput: AddToCartInput | null;
  addLabel: string;
  addDisabled: boolean;
  /** How the product is added, from the product read (undefined while pending,
   * in mock mode, or when the read carried none). A gift card, a configured
   * bundle or a product not sold here has no `addInput`, so the panel shows
   * `degraded`; a page branches on `purchase.kind` to show its own form
   * (`planCartAdd`) instead. */
  purchase?: StorefrontPurchase;
  /** Where to send a customer who can't buy this wine. Client-side-verified to
   * be sellable when commerce is configured (null until a candidate is
   * confirmed, or when none qualify); the top candidate, unverified, in mock
   * mode. Parts render it only in the states where this wine can't be bought. */
  alternative: AlternativeSuggestion | null;
  selectFormat: (formatId: string) => void;
  /** Choose one option value (e.g. Color → Black); selects the variation the
   * pure resolver lands on, and is a no-op when no variation carries it. */
  selectOptionValue: (optionId: string, optionValueId: string) => void;
  setCartQuantity: (quantity: number) => Promise<void>;
  /** Try again, after a price that didn't load (`view.summary.shown`). */
  retryPrice: () => void;
  submitAddToCart: () => void;
  openSidebar: () => void;
  /** Attach to the element that shows this wine (the panel or its card).
   * `product_viewed` (surface `page`) fires once half of it has been on screen
   * and the product has resolved; a panel with no attached element never
   * reports a view. */
  viewRef: (node: Element | null) => void;
}

/** How long a panel given a site session waits for its purchase-context read
 * before failing open. Bounds the time the buy button can stay pending. Where a
 * customer may have prices of their own it covers the session read too. */
export const PURCHASE_CONTEXT_DEADLINE_MS = 6000;

// One purchase-context read: the failure policy lives here, the state setting
// stays with the caller. Once this page has signed out (page-sign-out.ts) the
// client sends nothing, and no answer is wanted.
function readCustomerContext(
  config: StorefrontApiConfig,
  variationIds: string[],
  lens: PurchaseLens,
  apply: (context: CustomerPurchaseContext | null) => void,
  /** False once the caller no longer wants the answer (it settled another way,
   * unmounted, or the page signed out); a late answer is then neither logged
   * nor applied. */
  isWanted: () => boolean = () => !hasPageSignedOut(),
  credentials: RequestCredentials = 'include',
): Promise<void> {
  return createCustomerContextClient(config, { credentials })
    .fetchPurchaseContext(variationIds)
    .then((context) => {
      if (!isWanted()) return;
      if (context == null && lens === 'allocation') {
        // Without affirmative data the view model degrades to members-only
        // rather than asserting "Not in your current allocation".
        console.error(
          'usePurchasePanel: purchase context unavailable — member sees the members-only state.',
        );
      }
      apply(context);
    });
}

// The store's sign-in returning to the current page, or nothing when it cannot
// be built (it runs during render, so it never throws; the panel then offers
// no sign-in action, as it would without `signInHref`).
function sharedSignInHref(): string | undefined {
  try {
    return customerSessionStore.createSignInUrl();
  } catch (error) {
    console.error('usePurchasePanel: the store sign-in URL could not be built.', error);
    return undefined;
  }
}

interface ContextRead {
  /** Undefined where the panel has no session to tell. */
  visitor: PurchasePanelSession['status'] | undefined;
  /** Null when the read failed. */
  pricing: VariationPricing[] | null;
}

// Stable identity for the pending/empty case so the view useMemo doesn't churn
// on every render before the product resolves.
const NO_VARIATIONS: StorefrontProductVariation[] = [];
const EMPTY_CANDIDATES: AlternativeCandidate[] = [];

export function usePurchasePanel(options: UsePurchasePanelOptions): UsePurchasePanelResult {
  const {
    storefrontApi,
    slug,
    cartSeed,
    fallbackPriceLabel,
    unitNoun = 'bottle',
    lens = 'retail',
    waitingListHref,
    signInHref,
    customerContextApi,
    session,
    clubUpsell,
    restricted,
    publicQuantityLimit,
    requestCap,
    requestHref,
    alternativeCandidates,
  } = options;
  // A site that passes 0.7.x's `session` or `customerContextApi` holds its own
  // session: the panel behaves exactly as 0.7.2 did. Otherwise it follows the
  // page's one shared session read, which it starts if nothing else on the page
  // has. Without a storefront API there is no session at all.
  const followsSharedSession =
    session === undefined && customerContextApi === undefined && Boolean(storefrontApi);
  const sharedSession = useCustomerSession(followsSharedSession ? storefrontApi : undefined);
  // The shared read stands in for a site `session`: it settles once per page
  // load (a sign-out reloads the page), and a failed read counts as signed out.
  const effectiveSession: PurchasePanelSession | undefined =
    session ??
    (followsSharedSession
      ? { status: sharedSession.status === 'unknown' ? 'anonymous' : sharedSession.status }
      : undefined);
  const hasSiteSession = effectiveSession !== undefined;
  // A site's session settles ONCE per mounted panel: the first settled status is
  // frozen, so nothing below can see the visitor change (a site whose visitor
  // changes remounts the panel). A later change is a contract violation that is
  // logged once, never recovered from. The shared read is followed as it is: it
  // changes only when the page signs out, or when Try again finds out who it is.
  const suppliedStatus = effectiveSession?.status;
  const [settledStatus, setSettledStatus] = useState<'anonymous' | 'authenticated' | undefined>(
    undefined,
  );
  const sessionStatus = settledStatus ?? suppliedStatus;
  const hasLoggedViolation = useRef(false);
  const hasSuppliedSession = session !== undefined;
  useEffect(() => {
    if (hasSuppliedSession) notePanelHasSiteSession();
  }, [hasSuppliedSession]);
  useEffect(() => {
    if (!hasSiteSession || followsSharedSession) return;
    if (settledStatus === undefined) {
      if (suppliedStatus !== undefined && suppliedStatus !== 'pending') {
        setSettledStatus(suppliedStatus);
      }
      return;
    }
    if (suppliedStatus !== settledStatus && !hasLoggedViolation.current) {
      hasLoggedViolation.current = true;
      console.error(
        `usePurchasePanel: the \`session\` prop changed from "${settledStatus}" to "${suppliedStatus}" after it settled. It must settle once per mounted panel; remount the panel (a React \`key\` on the visitor) when the visitor changes. The panel keeps showing "${settledStatus}".`,
      );
    }
  }, [followsSharedSession, hasSiteSession, settledStatus, suppliedStatus]);
  const labels = { ...DEFAULT_ADD_LABELS, ...options.labels };

  const { cart, isMutating, isSigningOut } = useCartStore();
  // Mount gate: false on the server and the first client render (so hydration
  // matches SSR), then true after the effect runs. Gating the CTA on this turns
  // a silently-inert pre-hydration button into a visibly-disabled one.
  const [isHydrated, setIsHydrated] = useState(false);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [isDirectlyAuthenticated, setIsAuthenticated] = useState(false);
  // With a site session: the variations the context read waits to ask about.
  const [contextVariationIds, setContextVariationIds] = useState<string[] | null>(null);
  // The context read, once it has settled (success, failure or rejection): its
  // prices, and whom it was read for. One for somebody else is not used.
  const [contextRead, setContextRead] = useState<ContextRead | null>(null);
  const isContextSettled = contextRead !== null && contextRead.visitor === sessionStatus;
  const pricing = isContextSettled ? contextRead.pricing : null;
  const isAuthenticated = hasSiteSession
    ? sessionStatus === 'authenticated'
    : isDirectlyAuthenticated;
  // The retail opt-in: only a settled site session tells the view model who the
  // visitor is; without one it is absent, exactly as 0.7.1.
  const visitor: 'anonymous' | 'signed-in' | undefined =
    sessionStatus === 'anonymous'
      ? 'anonymous'
      : sessionStatus === 'authenticated'
        ? 'signed-in'
        : undefined;
  // The wait for the customer's own price. A new one starts it again.
  const [priceWait, setPriceWait] = useState({ failed: false });
  const showsOwnPrices = useShowsCustomerPrices(storefrontApi);
  const priceRead = followsSharedSession
    ? priceReadOf(showsOwnPrices, sharedSession, pricing, priceWait.failed)
    : undefined;
  const customPrices = isAuthenticated ? sharedSession.customPrices : undefined;
  const ownPriceWait = customPrices ? priceWait : null;
  const [productRead, setProductRead] = useState(0);
  const [availability, setAvailability] = useState<VariationAvailability[] | null>(null);
  const [memberships, setMemberships] = useState<CustomerMembership[] | null>(null);
  const [errorLimit, setErrorLimit] = useState<QuantityLimit | null>(null);
  // null = the client product read hasn't resolved yet (pending). A resolved
  // value always has a variations array and a possibly-null cartProduct.
  const [resolution, setResolution] = useState<ResolvedCartProduct | null>(null);
  // The recovery suggestion, once resolved (verified sellable when configured).
  const [alternative, setAlternative] = useState<AlternativeSuggestion | null>(null);

  useEffect(() => {
    setIsHydrated(true);
  }, []);

  // The page signed out: nothing of the customer stays in the panel. It shows
  // the public price and a signed-out visitor until the page reloads.
  useEffect(
    () =>
      onPageSignedOut(() => {
        setContextRead(
          (read) =>
            read && {
              visitor: followsSharedSession ? 'anonymous' : read.visitor,
              pricing: null,
            },
        );
        setAvailability(null);
        setMemberships(null);
        setErrorLimit(null);
        setIsAuthenticated(false);
      }),
    [followsSharedSession],
  );

  // One time limit from the first moment to the price: the session read, the
  // product and the price together. A late price is not used.
  const isWaitingForPrice = priceRead === 'loading' && sharedSession.customPrices !== 'away';
  useEffect(() => {
    if (!isWaitingForPrice) return;
    const deadline = setTimeout(() => {
      console.error(
        `usePurchasePanel: the price did not load within ${PURCHASE_CONTEXT_DEADLINE_MS} ms.`,
      );
      setPriceWait({ failed: true });
    }, PURCHASE_CONTEXT_DEADLINE_MS);
    return () => clearTimeout(deadline);
  }, [isWaitingForPrice]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: slug/cartSeed/storefrontApi/customerContextApi/lens/hasSiteSession are page-render constants.
  useEffect(() => {
    // Unconfigured commerce: synthesize the mock resolution from the CMS seed
    // alone — no storefront read, and no purchase context to layer on.
    if (!storefrontApi) {
      setResolution(resolveCartProduct(cartSeed, null, { configured: false }));
      return;
    }

    let cancelled = false;

    function fetchCustomerContext(variationIds: string[]) {
      void readCustomerContext(
        customerContextApi ?? (storefrontApi as StorefrontApiConfig),
        variationIds,
        lens,
        (context) => {
          if (cancelled) return;
          setContextRead({ visitor: undefined, pricing: context?.pricing ?? null });
          setAvailability(context?.availability ?? null);
          setMemberships(context?.memberships ?? null);
        },
      );
    }

    // Self-fetch the storefront product from the CMS join key + public config
    // (RULES.md Rule 1: the server never reads the storefront). On resolution,
    // build the cart input, then layer on credentialed purchase context.
    void fetchStorefrontProductBySlug(slug, {
      baseUrl: storefrontApi.baseUrl,
      publishableKey: storefrontApi.publishableKey,
    }).then((product) => {
      if (cancelled) return;
      const resolved = resolveCartProduct(cartSeed, product, { configured: true });
      setResolution(resolved);
      if (resolved.variations.length === 0) return;

      const variationIds = resolved.variations.map((variation) => variation.id);
      if (hasSiteSession) {
        // The context read waits for the site's session (the effect below).
        setContextVariationIds(variationIds);
      } else if (lens === 'allocation') {
        // Once this page has signed out the auth client sends nothing, and an
        // answer or failure that lands after that moment is not applied.
        const auth = createStorefrontAuthClient(storefrontApi as StorefrontApiConfig);
        auth
          .getSession()
          .then((session) => {
            if (cancelled || hasPageSignedOut() || session.status !== 'authenticated') return;
            setIsAuthenticated(true);
            // Customer context is only meaningful with a session — anonymous
            // credentialed reads would all come back null anyway.
            fetchCustomerContext(variationIds);
          })
          .catch((error) => {
            if (hasPageSignedOut()) return;
            // Fail closed into the members-only state — but never silently.
            console.error('usePurchasePanel: session read failed — rendering members-only.', error);
          });
      } else {
        fetchCustomerContext(variationIds);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [productRead]);

  // With a site session: the purchase-context read, once the product has given
  // its variations AND the session is known, so an answer is never read before
  // it. The allocation lens only reads for a signed-in visitor (an anonymous
  // read would come back empty anyway). Depends on the config's VALUES, not its
  // identity, so a caller that builds the config inline cannot loop it.
  const contextConfig = customerContextApi ?? storefrontApi;
  const hasStorefrontApi = Boolean(storefrontApi);
  const contextBaseUrl = contextConfig?.baseUrl;
  const contextPublishableKey = contextConfig?.publishableKey;
  useEffect(() => {
    if (!hasSiteSession || !hasStorefrontApi || contextVariationIds === null) return;
    if (contextBaseUrl === undefined || contextPublishableKey === undefined) return;
    if (sessionStatus === 'pending') return;
    if (lens === 'allocation' && sessionStatus !== 'authenticated') return;
    // The page went away: what was read is dropped, and what was asked is not
    // used (the cleanup below), as on the list cards. Somebody else may have
    // been signed in when it was answered. It is read again once the customer
    // is known again.
    if (customPrices === 'away') {
      setContextRead(null);
      setAvailability(null);
      setMemberships(null);
      setPriceWait((wait) => (wait.failed ? { failed: false } : wait));
      return;
    }
    if (customPrices === 'checking') return;
    // The wait for the customer's price is over, or it isn't known who is
    // signed in: fail open, as below.
    if (ownPriceWait?.failed || customPrices === 'failed') {
      setContextRead({ visitor: sessionStatus, pricing: null });
      setAvailability(null);
      setMemberships(null);
      return;
    }

    // The read settles exactly once: by its answer, its rejection or its
    // deadline, whichever comes first. Each of the last two, and an answer with
    // no context, fails open (the platform still refuses the add) and is
    // logged, so the buy button is never left pending and never opens silently.
    // Once this page has signed out it does not settle at all: the client sends
    // nothing, and an answer, a rejection or the deadline arriving after that
    // moment changes nothing.
    let cancelled = false;
    let settled = false;
    const isWanted = () => !cancelled && !settled && !hasPageSignedOut();
    const settle = (answer: CustomerPurchaseContext | null) => {
      if (!isWanted()) return;
      settled = true;
      const context = ownPriceWait ? answerForCustomer(answer) : answer;
      clearTimeout(deadline);
      setContextRead({ visitor: sessionStatus, pricing: context?.pricing ?? null });
      setAvailability(context?.availability ?? null);
      setMemberships(context?.memberships ?? null);
      if (context === null && ownPriceWait) setPriceWait({ failed: true });
    };
    const deadline = setTimeout(() => {
      if (!isWanted()) return;
      console.error(
        `usePurchasePanel: purchase context read exceeded ${PURCHASE_CONTEXT_DEADLINE_MS} ms — failing open.`,
      );
      settle(null);
    }, PURCHASE_CONTEXT_DEADLINE_MS);
    readCustomerContext(
      { baseUrl: contextBaseUrl, publishableKey: contextPublishableKey },
      contextVariationIds,
      lens,
      (context) => {
        if (context == null && lens === 'retail') {
          console.error('usePurchasePanel: purchase context unavailable — failing open.');
        }
        settle(context);
      },
      isWanted,
      // A visitor the shared read did not find signed in (`anonymous`, or
      // `unknown` shown as signed out) is asked about without cookies, so the
      // answer cannot carry a customer's prices, memberships or badge.
      followsSharedSession && sessionStatus !== 'authenticated' ? 'omit' : 'include',
    ).catch((error) => {
      if (!isWanted()) return;
      console.error('usePurchasePanel: purchase context read rejected — failing open.', error);
      settle(null);
    });
    return () => {
      cancelled = true;
      clearTimeout(deadline);
    };
  }, [
    hasSiteSession,
    followsSharedSession,
    hasStorefrontApi,
    contextBaseUrl,
    contextPublishableKey,
    contextVariationIds,
    sessionStatus,
    customPrices,
    ownPriceWait,
    lens,
  ]);

  // product_viewed (surface `page`) once the site-attached element has been on
  // screen and the product has resolved, live or mock.
  const viewRef = useProductView(panelProductView({ resolution, slug, cartSeed }));

  // Recovery suggestion. The server can't verify candidates (RULES.md Rule 1:
  // no storefront reads at SSR), so the island does it: when commerce is
  // configured and THIS wine is unsellable, fetch candidates in rank order and
  // surface the first that resolves to a sellable product — suppressing the CTA
  // entirely if none qualify, so it never points at another dead PDP. When
  // commerce is unconfigured, or this wine is itself sellable (the CTA is only a
  // rarely-shown nicety then), pass the top candidate through unverified.
  // biome-ignore lint/correctness/useExhaustiveDependencies: storefrontApi/alternativeCandidates are page-render constants; the gate is `resolution`.
  useEffect(() => {
    if (resolution === null) return;
    // A gift card or a configured bundle is sold, through the page's own form
    // (`planCartAdd`), so it suggests no other wine and reads none. A product
    // not sold here is unsellable on this site, and gets the verified
    // suggestion like any other.
    const purchaseKind = resolution.purchase?.kind;
    if (purchaseKind === 'gift-card' || purchaseKind === 'configured-bundle') {
      setAlternative(null);
      return;
    }
    const candidates = alternativeCandidates ?? EMPTY_CANDIDATES;
    const top = candidates[0];
    if (!top) {
      setAlternative(null);
      return;
    }

    if (!storefrontApi || resolution.cartProduct != null) {
      setAlternative({ label: top.label, href: top.href });
      return;
    }

    let cancelled = false;
    void (async () => {
      for (const candidate of candidates) {
        if (!candidate.slug) continue;
        const product = await fetchStorefrontProductBySlug(candidate.slug, {
          baseUrl: storefrontApi.baseUrl,
          publishableKey: storefrontApi.publishableKey,
        });
        if (product?.defaultVariation?.price != null) {
          if (!cancelled) setAlternative({ label: candidate.label, href: candidate.href });
          return;
        }
      }
      if (!cancelled) setAlternative(null);
    })();

    return () => {
      cancelled = true;
    };
  }, [resolution]);

  const isProductPending = resolution === null;
  const variations = resolution?.variations ?? NO_VARIATIONS;
  const productOptions = resolution?.options;
  const cartProduct = resolution?.cartProduct ?? null;
  // Tri-state: while the read is pending we don't know yet, so leave it
  // undefined (purchasable default, CMS price). Only an affirmative resolution
  // with no cart product asserts the degraded state.
  const hasCartProduct = isProductPending ? undefined : cartProduct != null;
  // A panel on the shared session needs no sign-in link from the site: the
  // store's sign-in, returning to this page. Built only for a visitor known to
  // be signed out, so never during SSR or the hydration render.
  const effectiveSignInHref =
    signInHref ??
    (followsSharedSession && sessionStatus === 'anonymous' ? sharedSignInHref() : undefined);
  const view = useMemo(
    () =>
      buildPurchasePanelView({
        variations,
        options: productOptions,
        selectedVariationId: selectedId,
        lens,
        isAuthenticated,
        visitor,
        waitingListHref,
        signInHref: effectiveSignInHref,
        pricing,
        priceRead,
        availability,
        memberships,
        cartLines: cart?.lines ?? [],
        fallbackPriceLabel,
        hasCartProduct,
        errorQuantityLimit: errorLimit,
        unitNoun,
        clubUpsell,
        restricted,
        publicQuantityLimit,
        requestCap,
        requestHref,
      }),
    [
      availability,
      cart,
      clubUpsell,
      errorLimit,
      fallbackPriceLabel,
      hasCartProduct,
      isAuthenticated,
      lens,
      memberships,
      priceRead,
      pricing,
      productOptions,
      publicQuantityLimit,
      requestCap,
      requestHref,
      restricted,
      selectedId,
      effectiveSignInHref,
      unitNoun,
      variations,
      visitor,
      waitingListHref,
    ],
  );

  const selectedVariation = variations.find(
    (variation) => variation.id === view.selectedVariationId,
  );
  // With a site session the buy button is not enabled before the permission
  // answer: pending until the session has settled and, when a read is due, its
  // first answer has landed (success or failure; a failed read fails open).
  const isReadDue =
    hasSiteSession &&
    Boolean(storefrontApi) &&
    contextVariationIds !== null &&
    (lens === 'retail' || sessionStatus === 'authenticated');
  const isPermissionPending =
    hasSiteSession && (sessionStatus === 'pending' || (isReadDue && !isContextSettled));
  // The cart line's price is the one the panel shows, and none when it shows
  // none. Elsewhere it starts at retail, as it always has.
  const entry = pricing?.find((each) => each.variationId === selectedVariation?.id);
  const linePrice = view.summary.shown ?? entry;
  const addInput =
    cartProduct && selectedVariation
      ? buildSelectedCartInput(cartProduct, selectedVariation, linePrice, cartSeed.title)
      : cartProduct;
  // The action's own (card) viewRef is never attached here: the panel reports
  // the page view above.
  const addAction = usePurchaseAction({
    input: addInput,
    labels: {
      ...labels,
      // `resolved` policy should not normally enter a commerce-loading state,
      // but keep a deterministic fallback for adapter/runtime gaps.
      checking: labels.add,
    },
    policy: {
      kind: 'resolved',
      canPurchase: view.canPurchase,
      pending: isProductPending || isPermissionPending,
    },
  });

  useEffect(() => {
    if (addAction.error?.quantityLimit) setErrorLimit(addAction.error.quantityLimit);
  }, [addAction.error]);

  function selectFormat(formatId: string) {
    setSelectedId(formatId);
    setErrorLimit(null);
  }

  function selectOptionValue(optionId: string, optionValueId: string) {
    const variation = resolveVariationForOptionValue(
      variations,
      selectedId,
      optionId,
      optionValueId,
    );
    if (variation) selectFormat(variation.id);
  }

  function retryPrice() {
    if (view.summary.shown?.kind !== 'failed') return;
    const { status, customPrices } = sharedSession;
    if (status === 'unknown' || customPrices === 'failed') {
      setPriceWait((wait) => (wait.failed ? { failed: false } : wait));
      customerSessionStore.retryRead();
      return;
    }
    setPriceWait({ failed: false });
    setContextRead((read) => read && { ...read, pricing: null });
    // The product didn't load, so there was no size to ask a price for.
    if (variations.length === 0) {
      setResolution(null);
      setProductRead((read) => read + 1);
    }
  }

  async function setCartQuantity(quantity: number) {
    if (!view.cartLine) return;
    try {
      await cartStore.updateItem(view.cartLine.id, quantity);
    } catch (error) {
      const payload = toCartErrorPayload(error);
      if (payload.quantityLimit) setErrorLimit(payload.quantityLimit);
    }
  }

  return {
    view,
    isAuthenticated,
    isHydrated,
    isProductPending,
    isAdding: addAction.isAdding,
    isMutating,
    isSigningOut,
    addInput,
    addLabel: addAction.label,
    addDisabled: addAction.disabled,
    purchase: resolution?.purchase,
    alternative,
    selectFormat,
    selectOptionValue,
    setCartQuantity,
    retryPrice,
    submitAddToCart: addAction.submit,
    openSidebar: () => cartStore.openSidebar(),
    viewRef,
  };
}
