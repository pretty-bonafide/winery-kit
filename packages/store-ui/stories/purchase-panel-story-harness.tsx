// The stories' imperative shell. It answers the panel's Storefront API
// requests from the pure fixtures (no network), points the shared cart at an
// in-memory adapter, and starts the page's session read over for each story.
// Only then does it mount the panel, so the panel's own session read starts
// after the reset, never before it.
import { useEffect, useState } from 'react';
import type { CartAdapter, CartLine, CartSnapshot } from '@bonafide/store-kit/cart';
import { cartStore } from '@bonafide/store-kit/cart';
import { useCartStore } from '@bonafide/store-kit/react';
import type { StorefrontApiConfig } from '@bonafide/store-kit/storefront-api';
import { customerSessionStore } from '@bonafide/store-kit/storefront-api';
import { PurchasePanel, usePurchasePanelContext } from '../src/index.js';
import { EXAMPLE_STYLES, type ExampleLook, exampleClasses } from './example-looks.js';
import {
  STORY_ALTERNATIVES,
  STORY_SEED,
  STORY_SLUG,
  type StoryScenario,
  cartWithLines,
  initialCart,
  respond,
} from './purchase-panel-fixtures.js';

/** `assembled`: `<PurchasePanel classes>`. `composed`: `PurchasePanel.Root`
 * with parts and `PurchasePanel.States`. */
export type StoryTier = 'assembled' | 'composed';

export interface StoryHarnessProps {
  scenario: StoryScenario;
  tier: StoryTier;
  look: ExampleLook;
  /** How long each mock API answer takes, to show the pending render. */
  latencyMs: number;
  /** Offer a recovery link when the wine can't be bought. */
  withAlternative: boolean;
}

const STORY_HOST = 'store.storybook.test';

// Each mounted story gets its own API base, so an answer still in flight from
// the previous story never lands in this one.
const scenarios = new Map<string, { scenario: StoryScenario; latencyMs: number }>();
const PRICE_READS = ['purchase-context', 'pricing/base'];
let nextStoryId = 0;
let fetchInstalled = false;

function installStoryFetch() {
  if (fetchInstalled) return;
  fetchInstalled = true;
  const realFetch = globalThis.fetch.bind(globalThis);

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== STORY_HOST) return realFetch(input, init);

    const [storyId, ...rest] = url.pathname.split('/').filter(Boolean);
    const entry = scenarios.get(storyId);
    if (!entry) return jsonResponse({ error: 'unknown_story' }, 404);

    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    const waits = entry.scenario.priceRead === 'waits' && PRICE_READS.includes(rest.join('/'));
    await delay(waits ? 3_600_000 : entry.latencyMs, init?.signal ?? undefined);
    const answer = respond(entry.scenario, { method, path: `/${rest.join('/')}`, body });
    return jsonResponse(answer.body, answer.status);
  }) as typeof fetch;
}

function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// An in-memory cart: adds join a line of the same format, and a quantity of 0
// removes the line, as the store's cart does.
function createStoryCartAdapter(start: CartSnapshot): CartAdapter {
  let cart = start;
  return {
    async getCart() {
      return cart;
    },
    async addItem(input) {
      if (input.kind === 'gift-card' || input.kind === 'configured-bundle') {
        throw new Error('The purchase panel stories add products only.');
      }
      const quantity = input.quantity ?? 1;
      const existing = cart.lines.find((line) => line.purchaseOptionId === input.purchaseOptionId);
      const lines: CartLine[] = existing
        ? cart.lines.map((line) =>
            line === existing ? { ...line, quantity: line.quantity + quantity } : line,
          )
        : [
            ...cart.lines,
            {
              id: `line-${cart.lines.length + 1}`,
              productId: input.productId,
              purchaseOptionId: input.purchaseOptionId,
              variantId: input.variantId,
              sku: input.sku,
              title: input.display?.title ?? STORY_SEED.title,
              quantity,
              unitPrice: input.display?.unitPrice ?? 0,
            },
          ];
      cart = cartWithLines(lines);
      return cart;
    },
    async updateItem(lineId, quantity) {
      cart = cartWithLines(cart.lines.map((line) => (line.id === lineId ? { ...line, quantity } : line)));
      return cart;
    },
    async removeItem(lineId) {
      cart = cartWithLines(cart.lines.filter((line) => line.id !== lineId));
      return cart;
    },
    async createCheckout() {
      return { url: '#checkout' };
    },
  };
}

/** The pretend store for one mounted story, or null until it is set up. */
export function useStoryStore(
  scenario: StoryScenario,
  latencyMs: number,
): StorefrontApiConfig | null {
  const [storefrontApi, setStorefrontApi] = useState<StorefrontApiConfig | null>(null);

  useEffect(() => {
    installStoryFetch();
    const storyId = `story-${++nextStoryId}`;
    scenarios.set(storyId, { scenario, latencyMs });
    const cart = initialCart(scenario);
    cartStore.configure({ adapter: createStoryCartAdapter(cart), initialCart: cart });
    cartStore.closeSidebar();
    // The page's one session read, started over for this story's visitor.
    customerSessionStore.reset();
    setStorefrontApi({
      baseUrl: `https://${STORY_HOST}/${storyId}`,
      publishableKey: 'pg_pub_storybook',
      showCustomerPrices: scenario.ownPrice !== undefined,
    });
    return () => {
      scenarios.delete(storyId);
    };
  }, [scenario, latencyMs]);

  return storefrontApi;
}

export function StoryHarness(props: StoryHarnessProps) {
  const storefrontApi = useStoryStore(props.scenario, props.latencyMs);

  return (
    <div className={`sx-stage sx-look-${props.look}`}>
      <style>{EXAMPLE_STYLES}</style>
      {storefrontApi === null ? null : props.tier === 'assembled' ? (
        <AssembledPanel key={`${storefrontApi.baseUrl}#${props.withAlternative}`} {...props} storefrontApi={storefrontApi} />
      ) : (
        <ComposedPanel key={`${storefrontApi.baseUrl}#${props.withAlternative}`} {...props} storefrontApi={storefrontApi} />
      )}
      <CartStatus />
    </div>
  );
}

type PanelProps = StoryHarnessProps & { storefrontApi: StorefrontApiConfig };

// Tier 1: the pre-assembled panel. It takes no Root-only options
// (`restricted`, `requestHref`, `clubUpsell`, …).
function AssembledPanel({ scenario, storefrontApi, withAlternative }: PanelProps) {
  return (
    <PurchasePanel
      storefrontApi={storefrontApi}
      slug={STORY_SLUG}
      cartSeed={STORY_SEED}
      fallbackPriceLabel="$52"
      lens={scenario.lens}
      waitingListHref="#waiting-list"
      alternativeCandidates={withAlternative ? STORY_ALTERNATIVES : undefined}
      classes={exampleClasses}
    />
  );
}

// Tier 2: Root plus parts, every state designed through PurchasePanel.States.
function ComposedPanel({ scenario, storefrontApi, withAlternative }: PanelProps) {
  const c = exampleClasses;
  const summary = {
    row: c.priceRow,
    label: c.priceLabel,
    price: c.priceAmount,
    unit: c.priceUnit,
    retailPrice: c.retailPrice,
    savingsNote: c.savingsNote,
    retailBeside: c.retailBeside,
    promotionLine: c.promotionLine,
    priceFailed: c.priceFailed,
    priceRetry: c.priceRetry,
    caption: c.priceCaption,
  };
  const scarcity = (
    <div className={c.scarcityRow}>
      <PurchasePanel.ScarcityStatus className={c.scarcityStatus} />
      <PurchasePanel.ScarcityCap className={c.scarcityCap} />
    </div>
  );
  const renderers = {
    purchasable: () => (
      <div className={c.band}>
        <div className={c.priceBlock}>
          <PurchasePanel.Summary classes={summary} />
          <div className={c.clubUpsellRow}>
            <PurchasePanel.ClubUpsellLabel className={c.clubUpsellLabel} />
            <PurchasePanel.ClubUpsellPrice className={c.clubUpsellPrice} />
          </div>
          <PurchasePanel.ClubUpsellNote className={c.clubUpsellNote} />
          <PurchasePanel.ClubUpsellCta className={c.clubUpsellCta} />
        </div>
        <div className={c.controls}>
          <PurchasePanel.AddToCart className={c.buttonPrimary} />
        </div>
      </div>
    ),
    inCart: () => (
      <div className={c.band}>
        <div className={c.priceBlock}>
          <PurchasePanel.Summary classes={summary} />
          <PurchasePanel.CartNote className={c.cartNote} iconClassName={c.cartNoteIcon} />
        </div>
        <div className={c.controls}>
          <PurchasePanel.Stepper
            classes={{ root: c.stepper, button: c.stepperButton, value: c.stepperValue, divider: c.stepperDivider }}
          />
          <PurchasePanel.ViewCart className={c.buttonPrimary} />
        </div>
      </div>
    ),
    unavailable: () => (
      <div className={c.band}>
        <div className={c.priceBlock}>
          <PurchasePanel.Price className={c.unavailablePrice} as="p" />
          <PurchasePanel.EntitlementStatus className={c.entitlementValue} />
          <PurchasePanel.UnavailableNote className={c.unavailableNote} />
        </div>
        <div className={c.controls}>
          <AlternativeLink className={c.buttonOutline} />
        </div>
      </div>
    ),
    membersOnly: () => (
      <div className={c.band}>
        <div className={c.priceBlock}>
          {scarcity}
          <PurchasePanel.Summary classes={summary} />
          <PurchasePanel.MembersOnlyNote className={c.membersOnlyNote} />
        </div>
        <div className={c.controls}>
          <PurchasePanel.SignInCta className={c.buttonOutline} />
          <PurchasePanel.WaitingListCta className={c.buttonOutline} />
        </div>
      </div>
    ),
    notAllocated: () => (
      <div className={c.band}>
        <div className={c.priceBlock}>
          <PurchasePanel.Price className={c.unavailablePrice} as="p" />
          <PurchasePanel.EntitlementStatus className={c.entitlementValue} />
          <PurchasePanel.UnavailableNote className={c.unavailableNote} />
        </div>
        <div className={c.controls}>
          <AlternativeLink className={c.buttonOutline} />
          <PurchasePanel.WaitingListCta className={c.buttonOutline} />
        </div>
      </div>
    ),
    restricted: () => (
      <div className={c.band}>
        <div className={c.priceBlock}>
          {scarcity}
          <PurchasePanel.Summary classes={summary} />
          <PurchasePanel.ScarcityNote className={c.scarcityNote} />
        </div>
      </div>
    ),
    byRequest: () => (
      <div className={c.band}>
        <div className={c.priceBlock}>
          {scarcity}
          <PurchasePanel.Summary classes={summary} />
          <PurchasePanel.ScarcityNote className={c.scarcityNote} />
        </div>
        <div className={c.controls}>
          <PurchasePanel.RequestCta className={c.buttonRequest} />
        </div>
      </div>
    ),
    degraded: () => (
      <div className={c.band}>
        <div className={c.priceBlock}>
          <PurchasePanel.Summary classes={summary} />
        </div>
        <div className={c.controls}>
          <PurchasePanel.AddToCart className={c.buttonPrimary} />
        </div>
      </div>
    ),
  };

  return (
    <PurchasePanel.Root
      storefrontApi={storefrontApi}
      slug={STORY_SLUG}
      cartSeed={STORY_SEED}
      fallbackPriceLabel="$52"
      lens={scenario.lens}
      waitingListHref="#waiting-list"
      alternativeCandidates={withAlternative ? STORY_ALTERNATIVES : undefined}
      restricted={scenario.restricted}
      publicQuantityLimit={scenario.publicQuantityLimit}
      requestCap={scenario.requestCap}
      requestHref={scenario.requestHref}
      clubUpsell={scenario.clubUpsell}
      className={c.root}
    >
      <PurchasePanel.MemberBadge className={c.memberBadge} />
      <PurchasePanel.FormatSelector
        label="Format"
        classes={{
          root: c.formats,
          label: c.formatsLabel,
          card: c.formatCard,
          cardSelected: c.formatCardSelected,
          name: c.formatName,
          volume: c.formatVolume,
          price: c.formatPrice,
          retail: c.formatRetail,
        }}
      />
      {scenario.lens === 'allocation' ? (
        <PurchasePanel.States
          lens="allocation"
          purchasable={renderers.purchasable}
          inCart={renderers.inCart}
          membersOnly={renderers.membersOnly}
          notAllocated={renderers.notAllocated}
          byRequest={renderers.byRequest}
          degraded={renderers.degraded}
        />
      ) : (
        <PurchasePanel.States {...renderers} />
      )}
    </PurchasePanel.Root>
  );
}

// A custom part: the verified recovery suggestion, read from the panel's
// context. Placed only in states where this wine can't be bought.
function AlternativeLink({ className }: { className?: string }) {
  const { alternative } = usePurchasePanelContext();
  if (!alternative) return null;
  return (
    <a href={alternative.href} className={className}>
      {alternative.label} →
    </a>
  );
}

// The shared cart, read through store-kit: the same store the panel adds to.
function CartStatus() {
  const { cart, isSidebarOpen } = useCartStore();
  return (
    <p className="sx-cart-status">
      <span>
        Shared cart: {cart?.itemCount ?? 0} {cart?.itemCount === 1 ? 'item' : 'items'}
      </span>
      {isSidebarOpen && (
        <>
          <span>· cart drawer opened</span>
          <button type="button" onClick={() => cartStore.closeSidebar()}>
            close
          </button>
        </>
      )}
    </p>
  );
}
