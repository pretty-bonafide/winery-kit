# Winery Marketing Site — Requirements

Canonical requirements for the marketing, content, and commerce features of every winery
site we build. This is the **singular working reference**: when a site feature is added or
changed on any site, update this doc in the same PR. New sites are generated from this doc, not from
reading an existing site's code.

**File paths:** "Reference" lines point to the closest current implementation in a site
repo unless they name a kit package.

**How to use for a new site:** fill in the Per-Site Configuration table, then implement
every section marked *Required*. Sections marked *Optional* ship only if the brand needs them.

---

## 1. Per-Site Configuration

Everything that varies between winery sites. All other behavior in this doc is identical
across sites.

| Parameter | Description | Example |
|---|---|---|
| `{brand}` | Short lowercase brand slug, used in storage/cookie key prefixes | `example` |
| Marketing domain | Where the Astro site is served | `example.com` |
| Store origin | External platform storefront (checkout, hosted auth, club join) | `https://store.example.com` |
| `PUBLIC_PG_STOREFRONT_API_URL` | Public storefront API base | `https://store.example.com/api/public/v1` |
| `PUBLIC_PG_PUBLISHABLE_KEY` | Browser-safe API key | `pgpk_live_…` |
| Sanity project | CMS project ID + dataset | `<project-id>` / `production` |
| Time zone | IANA zone for event/date display and announcement scheduling | `America/Los_Angeles` |
| Brand tokens | Colors, fonts (Tailwind config) | per brand book |
| Lead-capture provider | Newsletter/contact/waiting-list delivery target | per brand |

**Configuration rule:** required provider config is fail-fast. Missing storefront,
Sanity, or conversion-provider env must stop local dev, build, or deploy before the
site can serve a misleading experience. The mock cart is only for explicit tests,
stories, and isolated component development; a winery site must never silently switch
to mock commerce because provisioning is incomplete.

---

## 2. Stack Baseline (Required)

- **Astro**, deployed as a **Cloudflare Worker**. Live builds prerender every page and a CMS
  publish triggers a rebuild; preview builds render on demand; `/api/*` routes are always on
  demand.
- **Sanity CMS** for editorial content; **storefront API** for commerce facts. Never store
  prices/inventory in the CMS as source of truth — CMS price fields are display fallbacks only.
- **Tailwind CSS**, strict **TypeScript**, functional-core/imperative-shell: commerce logic
  in pure modules (`src/lib/…`), side effects at the edges (adapters, API routes, components).
- All storefront API responses validated with **Zod** before use.
- All form/provider inputs validated at the boundary; secrets are read server-side only.

---

## 3. UTM Attribution (Required)

Capture campaign attribution on the marketing site and hand it to the store at checkout
and login, so orders are attributable even though checkout happens on another origin.

**Behavior**
- Capture `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` from the
  URL on **every page load** (a small component included in the base layout).
- Capture the external referrer's **hostname** (never the full URL); referrers from the
  site's own domain and configured `internalHosts` are internal and ignored.
- **Last-touch attribution:** new UTM params or an external referrer replace the stored
  record wholesale — never merge across touches.
- Store in `localStorage` key `pg_utm_v1` as `{ params, referrerDomain?, capturedAt }`
  with a **30-day TTL**;
  expired records read as "no attribution". Sites that predate the kit keep their original
  `{brand}_utm_v1` key through `configureUtmStorage` / `utmStorageKey`.
- Storage failures (private mode, disabled storage) degrade silently to no attribution.
- **Forwarding:** append stored params to (a) the checkout redirect URL and (b) on 0.7.x
  sites, the auth `return_to` URL, without overwriting params already present on the target
  URL. The store's sign-in (§7) returns to the site's own page, where the stored record
  still is, so its `return_to` carries no campaign parameters: the kit removes the UTM set
  and the ad click ids (`TOUCH_QUERY_PARAMS` in `utm/core.ts`, derived from the lists the
  capture reads) from the page URL, since on return they would read as a new touch and
  replace the stored one.

**Reference:** `src/components/UtmCapture.astro`, `src/lib/utm/core.ts`, `src/lib/utm/storage.ts`

---

## 4. Products with Variations (Required)

**Data split**
- **Sanity:** editorial product content (for wines: name, varietal, appellation, tasting
  notes, imagery) plus a `storefrontProductSlug` link field.
- **Storefront API:** commerce facts — product ID, variations, prices (cents), availability.
  Read by hydrated commerce islands using `PUBLIC_PG_STOREFRONT_API_URL` +
  `PUBLIC_PG_PUBLISHABLE_KEY`. The server-rendered HTML uses CMS display facts only.

**Two-template model**
- Every marketing-site product page is backed by a Sanity document: **specialized** pages
  for wines at `/wine/[slug]` and events at `/event/[slug]` (see §13), and the planned
  generic `/product/[slug]` page, which needs a minimal `product` document keyed by
  `storefrontProductSlug` (see `docs/general-product-pages-architecture.md`). A product with
  no CMS document can still sell on the hosted store, but has no marketing page.

**Purchase-state ladder (canonical)**

One pure state machine resolves every PDP purchase panel. It is implemented once, in
`winery-kit/packages/store-kit` (`src/pdp/purchase-panel-state.ts`), and consumed
through the `usePurchasePanel` hook and the `@bonafide/store-ui` `PurchasePanel`
compound API. Sites pick a **lens**; the lens decides which states are reachable:

| Lens | Model | Reachable states |
|---|---|---|
| `retail` (default) | Public catalog — anonymous visitors can buy | `purchasable` · `in-cart` · `unavailable` · `members-only` · `not-allocated` · `restricted` · `by-request` · `degraded` |
| `allocation` | Members-only store | `members-only` · `purchasable` · `in-cart` · `not-allocated` · `by-request` · `degraded` |

- `purchasable` — price + enabled add-to-cart. Member pricing swaps in per the pricing
  bullet below.
- `in-cart` — a cart line matches the selected variation: quantity stepper + VIEW CART.
- `unavailable` (retail) — availability blocks the purchase for a reason that is not the
  visitor's permission (a used-up per-customer cap, a `sold_out` status): muted price, no
  enabled purchase CTA; the alternative suggestion (below) fills the CTA slot.
- `members-only` — a visitor who is not signed in. Allocation: anonymous or non-member.
  Retail (see §7): the platform's customer-aware read denies THIS visitor the
  purchase (`!canAddToCart` or `permission: 'unavailable'`, no cap, not `sold_out`), no
  request path is open, and the visitor is known to be signed out (the page's shared
  session read, or a 0.7.x site's `session`). A 0.7.x panel given `customerContextApi`
  without `session` keeps a denial `unavailable`, exactly as before.
  Price visible, the members sentence ("Reserved for select members. Sign in
  to check your availability."), a SIGN IN action (the store's sign-in returning to the
  page, or the site's `signInHref`), the
  waiting-list CTA (retail: only when `waitingListHref` is supplied); never an enabled
  purchase CTA. The anonymous read cannot say *why* a wine is not public, so the state
  never promises that signing in unlocks it.
- `not-allocated` — a signed-in visitor the platform denies. Allocation: member without
  (or with exhausted) entitlement, no CTA; an exhausted one reads "You've reached your
  allocation limit." instead. Retail: the same denial as above — muted
  price, "Not in your current allocation", the waiting-list CTA (when supplied), no
  sign-in action.
- `restricted` (retail) — entitlement-gated wine on a public catalog: visible to
  everyone, purchasable by allocated customers. Only ever asserted from an affirmative
  offer-level `restricted` input (site/CMS-supplied). Copy is **scarcity-first**
  ("LIMITED ALLOCATION" / "Reserved for select members"), never membership mechanics;
  full-strength price (gated, not gone); sign-in prompt (may reveal availability) +
  club/list CTA; never an enabled purchase CTA.
- `by-request` — the platform wishlist: a **request to purchase that may be approved
  immediately**, not a notify-me list. Asserted from affirmative availability facts
  (`canAddToWishlist` without purchase permission) on either lens, and it outranks the
  unavailable / not-allocated dead ends. Full-strength price, "BY REQUEST" status,
  primary REQUEST TO PURCHASE CTA (a site-supplied link); on approval the panel re-resolves to purchasable.
- **Fractal scarcity status row** — restricted / by-request / members-only render one
  status-row anatomy (eyebrow · divider · cap): the public offer-level cap signed out
  ("LIMIT 6 PER CUSTOMER", "LIMIT 2 REQUESTS PER CUSTOMER", from `publicQuantityLimit` /
  `requestCap` inputs), the personal counter ("4 OF 6 BOTTLES REMAINING") signed in.
- `degraded` — a **first-class designed state**, not an environment fallback: nothing
  blocked the purchase, but the page could not wire an add-to-cart input (for example,
  no storefront product or sellable variation resolved). Renders the CMS fallback price and a **disabled**
  "UNAVAILABLE" CTA. Only ever asserted from an affirmative "no cart product" fact —
  callers that don't know assume purchasable.

Precedence — customer-meaningful facts win:
- `in-cart` outranks everything (the line is already held).
- An open request path (`by-request`) outranks the `unavailable` / `members-only` /
  `not-allocated` / `restricted` dead ends. On the retail lens an explicit `restricted: true`
  input keeps the `restricted` state, and a used-up cap stays `unavailable`; both outrank
  the permission-denied `members-only` / `not-allocated` arm.
- Availability facts (`unavailable` / `not-allocated` / `restricted`) outrank the
  `degraded` wiring gap.
- The allocation lens **fails closed**: when a credentialed read fails or hasn't loaded,
  render `members-only` — never fabricate `not-allocated` from missing data. The retail
  lens degrades the same reads to the anonymous retail render — except a `restricted`
  offer, which communicates its gate rather than defaulting to purchasable (never
  fabricate purchasability of a gated wine).

Every reachable state must have a designed render per site (the Pencil per-state mock
sheets). Sites compose `PurchasePanel.States`, whose props are lens-discriminated so
omitting a reachable state is a **compile error**.

**Behavior**
- The server-rendered product page fetches the Sanity document only. The hydrated
  purchase island fetches the storefront product by slug (`GET /products/:slug`) using
  the required public storefront config. If the product read returns no sellable cart
  input, the editorial page remains visible and the panel renders the designed
  **degraded** state (see ladder above).
- Add-to-cart is enabled only when the product resolves and the selected variation has
  a price.
- **All variations are purchasable.** When a product has more than one variation the PDP
  renders a format selector: `variations[]` **array order is the API contract**
  (server-sorted volume-ascending), `unitName` is the card label, `volumeMl` the volume
  line, prices formatted from cents. Single-variation products render the plain price.
- **Customer pricing is promotion evaluation.** The PDP island calls
  `POST /purchase-context` (credentialed, browser-side) and swaps in the pricing
  block's `customerPrice` with struck-through retail and the server-computed
  savings note when a promotion applies. The client never does price math and
  renders `appliedPromotions[].name` verbatim.
- **Club-discount upsell (optional).** Brands that run club discounts may market them to
  non-members on purchasable PDPs: a site-supplied, pre-formatted `clubUpsell` input
  (`{ label?, price?, note?, cta? }`) flows through the kit, which gates rendering —
  purchasable state only, never for active members (they see real promotion pricing),
  and never as a purchase path (add-to-cart stays the primary CTA). Anonymous visitors
  can't call `/pricing/preview`, so the strings come from site/CMS config — the client
  still does no price math. Presentation is brand-chosen from the
  `PurchasePanel.ClubUpsell*` parts: a primary price-row element
  (`label` "CLUB PRICE:" + `price`) or a secondary caption teaser (`note` + club-page
  `cta`). Ships dark until a site passes the input.
- **Customer availability and badges.** The same `purchase-context` response
  drives the unavailable / not-allocated states (muted price, "N OF M BOTTLES REMAINING"
  and "You've reached your allocation limit." from `quantityLimit`, no CTA — waitlist/wishlist
  is deferred) and the signed-in member badge (`clubName` rendered verbatim).
- **In-cart state.** A cart line matching the selected variation (`purchaseOptionId`)
  swaps the CTA to a quantity stepper + VIEW CART; `allocation_exceeded` errors carry
  `data.quantityLimit`, which caps the stepper client-side.
- **Alternative suggestion.** When a PDP's wine can't be purchased (no sellable
  storefront product, or the entitlement-gated unavailable state), suggest the best
  alternative as an outline CTA: the most recent current-collection vintage of the same
  wine ("TRY THE 2023 VINTAGE"), else another available wine ("TRY {NAME}"). Candidates
  must be linked to a storefront product; when the page itself is unsellable, the hydrated
  purchase island verifies candidates against the storefront so the CTA never points at another
  dead end.
- **Previous vintages.** The PDP lists up to three earlier vintages of the same wine
  (sibling documents matched by display name). Each entry **links to that vintage's wine
  page**. Earlier vintages are never invented: with no sibling documents, the section
  renders nothing.
- Every credentialed fetch failure degrades to the anonymous retail render; nothing
  blocks page render.
- Add-to-cart input carries `productId`, `purchaseOptionId` (= variation ID), `variantId`,
  `sku`, `quantity`, plus a `display` object (title, unitPrice, imageUrl, and a fixed
  bundle's `components`) used only for rendering — never as transaction truth.
  `display.unitPrice` is the price before promotions that the page shows this customer:
  their own when they have one, else retail, also for a member (the cart shows a member's
  price as a saving). Left out when it isn't known; the line then waits for the cart.

**Reference:** `src/pages/wine/[slug].astro`, `src/components/pdp/<Brand>PurchasePanel.tsx`,
`src/lib/wine-display.ts`; the state machine and data wiring live in the kit —
`winery-kit/packages/store-kit/src/pdp/purchase-panel-state.ts` (+ retail/allocation
test suites) and `winery-kit/packages/store-ui` (PurchasePanel compound API);
`docs/storefront-api-pdp-modifications.md` (decision record)

---

## 5. Cart + Cart Sidebar (Required)

**State management**
- A single external cart store (`useSyncExternalStore` pattern) shared by all Astro islands —
  indicator, sidebar, and add-to-cart buttons subscribe to one source of truth.
- Store state: `{ cart, error, isLoading, isMutating, isSigningOut, isSidebarOpen }`.
- **No optimistic math:** every mutation returns the full cart snapshot from the API and
  replaces state wholesale.
- Window events for cross-island coordination: `pg:cart-refresh` (refresh) and
  `pg:cart-open` (open sidebar + refresh). These are kit-level event names shared by
  every site; do not brand-prefix new implementations.

**Adapters (swappable at runtime, identical interface)**
1. **Mock adapter** (explicit tests, stories, and isolated component development only):
   Astro API routes under `/api/cart/*`, identity via `pg_mock_cart_id` cookie (path=/, lax,
   30-day).
2. **Storefront API adapter** (every winery site): activated by the `client:load`
   `CartRuntime` component from the required public config; calls the platform public v1
   cart endpoints with an
   `X-Cart-Token` header. Token created lazily via `POST /carts` and persisted in
   `localStorage` (`wine_turbo_public_cart_token`). `credentials: 'include'` on cart and
   checkout calls, so the platform decides each one for the customer signed in on the store
   (§7), or for an anonymous visitor. Cart requests, and their renewal, follow no redirect
   (`redirect: 'error'`: a redirect fails like a network failure, so the cart token never
   goes elsewhere). Cart requests never wait for the session read. A 0.7.x
   site that passes `customerContextApi` to `CartRuntime` keeps `credentials: 'omit'`.

**Cart contract** (normalized across adapters)
- `CartSnapshot`: `{ id, currency: 'USD', itemCount, subtotal (cents), checkoutUrl, lines, promotions?, quote?, updatedAt }`
- `CartLine`: `{ id, productId, purchaseOptionId?, variantId?, sku?, title, quantity, unitPrice (cents), priceStatus?, imageUrl?, components?, giftCard?, configuration?, event?, quantityFixed? }`
- **Prices are before promotions.** `unitPrice` is the store's `listPrice`, a customer's own
  price included, and `subtotal` adds the lines up. The page's price only fills the line
  it adds to until the cart answers. The store's cart is shown whole (lines, quantities,
  prices and the quote): when the drawer opens, and once after the shopper's changes, written
  or failed. A read that a change overtook, or of a cart another tab has replaced, is
  dropped. While the drawer stays open it keeps what it shows. The store's cart read also answers
  `price` and `subtotal` with promotions taken off; the kit does not use them. A club
  member's price is a promotion like any other.
- **The drawer's amounts are the checkout quote's.** `quote: { subtotal, savings }` is on
  the snapshot while a quote for its contents is there, and the drawer shows its
  subtotal, saving and total. It is asked only beside a cart read. While that is pending
  or after the quote failed, the drawer adds up the lines and shows no saving. When the
  cart can't be read after a change, `subtotalFailed` is set and the drawer shows Try
  again in the subtotal's place.
- **A failed change shows what the store has**, with its message, and checkout is open
  again once the cart was read (`lineSync[id].canCheckout`). A failed add stays beside
  the store's cart but counts in no total (`lineSync[id].notAdded`), and that line and a
  refused ticket hold checkout back.
- **A price that isn't known is never $0.** `priceStatus` is `loading` until the cart
  answers and `failed` when it didn't: the line says "The price didn't load." with Try
  again (`cartStore.retryRead()`), and the subtotal shows only when it is known. Checkout
  stays open. A cart that can't be read at all says "Your cart didn't load."
- **A stored change stays.** When the cart can't be read after a change was written, the
  adapter rejects with `CartUnreadError`; the store keeps the change and never sends it
  again.
- **Adds** (`CartAddInput`, tagged by `kind`): a product `{ kind?: 'product', productId, purchaseOptionId, quantity?, display? }`
  (unchanged; `kind` may be left out), a gift card `{ kind: 'gift-card', productId, amountCents, recipientEmail, message?, productSlug?, display? }`,
  and a configured bundle `{ kind: 'configured-bundle', productVariationId, choices, modifierIds?, expectedUnitPriceCents?, quantity?, productSlug?, display? }`.
  Only send a gift-card or configured add for a product whose `GET /products/{slug}`
  `purchase.kind` is `gift_card` or `configured_bundle` (the kit's `purchase.kind`
  `gift-card` / `configured-bundle`). A configured bundle's `choices` come from
  `resolveBundleChoices(purchase, picks)`, which matches the site's CMS picks to
  candidates by product slug and refuses (never substitutes) a slug not offered or
  offered twice, a group's units outside `minUnits`..`maxUnits`, or a candidate over
  `candidateCap`; it also gives `expectedUnitPriceCents`. A gift card's amount is
  checked with `checkGiftCardAmount(purchase, amountCents)`: an amount not in
  `purchase.amountsCents` is refused, never swapped. The adapter mints a gift card's
  `idempotencyKey` (a UUID) once per add and reuses it on every retry of that add.
- **Event tickets.** A ticket is a product add with
  `event: { id, startsAt, timezone, ticketClassName }`, built by `ticketAddInput`
  (`/events`). One line per ticket type, titled with the event. A refused ticket is
  `ticket_refused`, with the platform's reason in `refusal.reason` and, from checkout,
  the refused lines in `refusal.itemIds`. A refused line is sent again only when
  the shopper changes that line, so lowering another ticket type of the event does not
  clear its message. Lowering or removing a ticket is never refused.
- **Planning the add.** `planCartAdd({ seed, product, order? })` (`/pdp`) builds the add
  for every `purchase.kind` from the CMS seed, the product read and the shopper's order:
  a product (or no descriptor) is the unchanged default-variation add; a fixed bundle is
  that add with its wines in `display.components` (the line is captioned at once); a
  configured bundle needs `{ kind: 'configured-bundle', picks, expectedUnitPriceCents? }`
  (the CMS price shown, else the kit's); a gift card needs
  `{ kind: 'gift-card', amountCents, recipientEmail, message? }` (amount offered,
  recipient email required and passing `z.email()`, the platform's check, message within
  `messageMaxLength`). A configured bundle is added as its default variation. Anything
  else is a typed `problem` (`product-unread`, `not-sold-here`, `needs-order`,
  `order-mismatch`, `no-sellable-variation`, `gift-card-order-refused`,
  `bundle-choices-refused`), never a substitute. `buildStorefrontCartProduct` gives no add
  for a gift card, a configured bundle or a product not sold here; a list card asks
  `planCardPurchase(seed, product)` (given the product DETAIL read, the only one with
  `purchase`) whether to add, open the product page, or show it not sold, and passes its
  `viewedProduct` to `usePurchaseAction` so the card still reports `product_viewed`. A picker checks one choice group's `minUnits` / `maxUnits` / `candidateCap`
  with `canAddBundleUnit`, `maxBundleUnitsFor` and `isBundlePickComplete` (`/cart`).
  A gift-card or configured-bundle line is titled with the store's product name (the
  platform names it so on every cart read) and takes the platform's title once the add is
  answered; product lines keep their CMS title.
- **Gift cards in the cart read.** Until the platform's typed `lines` ship, a gift card
  is an `items` entry with `issues: "gift_card"` (`kind: "catalog"`, or `"custom"` for a
  card stored before amounts were variations), its recipient in `giftRecipientEmail`
  and message in `giftMessage`, and `traits.quantityFixed: true`. The kit reads it as
  `giftCard: { amountCents (its price), recipientEmail?, message? }` and
  `quantityFixed: true`. The platform refuses any `PATCH` on it, `quantity: 0`
  included (`quantity_fixed`): the line is removed with `DELETE`, and
  `cartStore.updateItem(id, 0)` does that.
- **Configured bundles in the cart read.** A configured bundle is a bundle item whose
  `configurationKey` is not empty; its wines are component items whose `choice` holds
  `chosenUnits`. The kit reads it as one captioned line, like a fixed bundle, with
  `configuration: { choices: [{ candidateVariationId, units }], modifierIds }` rebuilt
  from its components (empty `choices` when they cannot be read, which no add equals).
  The same choice added again joins its line; a different choice is a new line.
- **Bundles.** `GET /carts/current` returns a flat `items` list. A fixed bundle (a box of
  wines sold as one product) is ONE item with `parentItemId: null`, the bundle's own name,
  price and quantity, and a `components` array; each wine inside it also appears in `items`
  as a `kind: "component"` item whose `parentItemId` is the bundle item's id and whose
  quantity is the bundle's quantity × its count per bundle. The kit keeps only items with a
  null (or absent) `parentItemId` as lines, so a bundle counts once per unit in `itemCount`
  and the subtotal, and a wine that is only inside a bundle is not "in cart" on its own
  page. `CartLine.components` is `{ title, quantity }[]`, the quantity per ONE bundle,
  read from the bundle item's `components`; a `components` the kit cannot read leaves the
  line without it, never without the cart.

**Sidebar behavior**
- Opens automatically on add-to-cart success; stays open on errors with a retry affordance.
- Quantity update and line removal mutate via the adapter and re-render from the returned snapshot.
- A bundle line shows `Includes: <wine> × <count per bundle> · …` under its name
  (`CartLine.components`, `bundleIncludesCaption`); a site rewords it with the sidebar's
  `includesCaption` prop. An add may caption it at once from the product read; once the
  add is answered the platform's caption replaces it (one the platform's line lacks keeps
  the add's). Its stepper and Remove act on the bundle line like any other.
  A configured bundle is captioned the same way, with the chosen wines.
- A gift-card line (`giftCard`, `quantityFixed`) has Remove and no quantity stepper, and
  shows `For <recipient email>` under its name when the card has one (`recipientCaption`
  rewords it).
- A ticket line shows its ticket type and the event's date in the venue's time zone, and
  a refusal on its own line, in the words of `ticketCopy` (`ticketCartCopy` from
  `/events`). Without `ticketCopy` it has no caption and shows the platform's message.
- A gift-card or configured-bundle add shows its line at once and settles when the
  platform answers. A refused one is taken back off the cart (the line goes, or returns to
  its quantity before the add) and the platform's message shows as the cart error.
- **Items in the customer's own cart on the store.** Below the lines, or below "Your cart is
  empty.", a signed-in customer reads "You have 2 items saved in a separate cart." ("1 item"
  for one) and "View saved cart", a link in the same tab to `/cart` on the host of the API
  base URL. The kit reads `GET /carts/saved` each time the drawer opens while the page's
  shared session (§7) is `authenticated`, never on page load. Closing the drawer, another
  customer, another cart token or a sign-out drops the number and an answer still under
  way; while the drawer is open a new customer or token asks again. A hidden polite status
  region announces the sentence, and the focus stays. A visitor, 0, a failed read and a
  `404` (an older store) show nothing. `savedCartMessage` and `savedCartLabel` reword it.
- Errors render inline in the sidebar (typed error payload, see §9); recoverable errors keep
  buttons enabled for retry.

**Reference:** `packages/store-kit/src/cart/` (store, types, adapters), `src/components/cart/`,
`docs/themeable-component-template.md` (presentation layer)

---

## 6. Checkout (Required)

- Triggered from the cart sidebar. Flow: read the stored touch → `POST /checkout/session`
  (body `{ attribution }` from `checkoutAttributionOf`, or `{}` with no touch) → receive
  `{ checkoutUrl, sessionId }` → redirect via
  `window.location.href = appendUtmToUrl(checkoutUrl, utm)`. The store ignores the `utm`
  key kits before 0.15.0 sent, so those orders recorded as Direct.
- Checkout happens entirely on the **store origin** — the marketing site never handles
  payment, shipping, or compliance.
- On failure: surface `checkout_unavailable` in the sidebar, keep it open, allow retry.

---

## 7. Login / Auth (Required)

**Model: the store holds the one sign-in.** No winery site holds a session, a customer
token or a secret key, and a site has no auth route. The store (the platform's host on the
winery's own domain, `{store origin}`) runs the hosted OTP form and keeps the sign-in in its
own HttpOnly cookies. A site's pages call the public storefront API on that host directly
(`PUBLIC_PG_STOREFRONT_API_URL`; every call carries `X-Publishable-Key` and
`credentials: 'include'`), and the browser attaches the sign-in. Page script never sees,
holds or stores a customer token. The kit owns the client: `customerSessionStore`
(`@bonafide/store-kit/storefront-api`) and `useCustomerSession`
(`@bonafide/store-kit/react`).

**Sign-in works only where the page and the store share a registrable domain**
(`www.example.com` and `store.example.com`). The browser attaches the store's cookies
nowhere else: a page on a preview host on another domain, a `*.workers.dev` fallback or
`localhost` shows every visitor signed out, and its cart is an anonymous cart.

**Behavior**
- **One session read per page load, shared.** `GET {API}/auth/session` →
  `{ status: 'anonymous' }` or `{ status: 'authenticated', customer: { id, firstName?, email? } }`.
  The kit reads it once per page load and every consumer shares the answer: every purchase
  panel given no `session` (both lenses) and any account link the site renders with
  `useCustomerSession()`. Three cases read again: another tab signs out while the read runs,
  Try again after a read that failed (`retryRead()`), and a page that comes back (below). The status is `pending`
  until the read ends, then `authenticated` or `anonymous` as the store answered, or
  `unknown` when the read failed, was answered with an error, or had not answered within
  6 s (`CUSTOMER_SESSION_DEADLINE_MS`). `unknown` is logged, renders as signed out, and causes
  nothing else. `customer` is for display only (an account greeting), never an
  authorization fact: the platform decides every request itself. Against today's platform,
  which can answer `401 { error: 'token_expired' }`, the read calls `POST {API}/auth/refresh`
  once and reads again.
- **Cart and checkout requests carry the sign-in** (`credentials: 'include'`), so the
  platform decides each one for the signed-in customer, or for an anonymous visitor when
  there is no sign-in. They never wait for the session read (§5). Against today's
  platform, a cart request answered `401 { error: 'token_expired' }` is renewed once
  (`POST {API}/auth/refresh`) and retried once, and that answer stands; nothing is shared
  with the session read. A cart sent without cookies (a 0.7.x site) never renews.
- **A purchase panel shows a visitor not known to be signed in nothing a signed-out
  visitor would not.** The kit enforces this for two reads only, the session read and a
  panel's purchase-context read: when the shared read is `anonymous` or `unknown`, the
  panel's purchase-context read is sent without cookies, so it cannot come back with a
  customer's prices, memberships or the signed-in badge. Product cards are the named
  limit below.
- **Sign in:** `customerSessionStore.signIn(returnTo?)` (or an anchor to
  `createSignInUrl(returnTo?)`) is a full page visit to
  `{API}/auth/login?return_to={url}&key={publishableKey}`; the store signs the customer in
  on its host and returns to `{url}`. `return_to` defaults to the current page, without its
  campaign parameters (§3; the rest of the query and the fragment are kept), and is refused
  (the call throws, nothing is visited) unless it is an http(s) URL on the page's own
  origin. A username and password in it, or in the page's URL, are dropped. A purchase
  panel's SIGN IN defaults to the same URL; a site's `signInHref`
  overrides it.
- **Sign out, then reload or navigate:** `customerSessionStore.signOut()` sends one
  `POST {API}/auth/logout`, with redirects not followed and no renewal; a second call while
  one runs joins it. The body is `{ "cartToken": "…" }`: the token of the cart the page
  uses, from the storage of the adapter the cart store uses now. A page without a cart
  runtime, or with a cart adapter the kit did not make, takes it from the `tokenStorageKey`
  of the `storefrontApi` the session store was configured with, or the default key, so
  every island gets the same `storefrontApi`. The store moves that cart into the customer's
  account and answers `200` with `cart`: `moved`, `nothing_to_move`, `kept_for_checkout`,
  `token_not_valid` or `not_signed_in`. Only the endpoint's own 2xx, read to its end,
  counts. On it the kit removes the cart token stored there, whichever it is; the shared session becomes `anonymous`, and the page reloads, or
  `signOut({ redirectTo })` goes to that URL. `redirectTo` must be
  http(s) on the page's own origin (anything else is refused before the request is sent,
  and any username and password in it are dropped); one that is the current document, a
  fragment at most differing, is gone to and then reloaded. The reload is the design: it
  ends every request in flight and every piece of in-memory state at once, so nothing is
  reconciled on the page. A session subscriber that throws, on this or any publication, is
  rethrown asynchronously and stops neither the other subscribers nor the navigation.
- **Cart changes finish before the sign-out is sent.** From the press the kit writes the
  changes that wait or are under way, for three seconds at most, then reads the token and
  sends the request. Until the answer the cart takes no new change (`isSigningOut` in its
  state; a call rejects with `cart_unavailable`) and its controls are off. An add not
  answered within the three seconds can be lost. The token of a cart whose creation began before a confirmed sign-out, in any
  tab, is not stored. A sign-out does not wait for another tab's changes, and can end a cart that a
  visitor starts there before the kit hears the answer.
- **`not_signed_in` keeps the token on a first try, and removes it on a retry.** On a first
  try nobody was signed in on the store, so the cart is the visitor's. After a try that got
  no confirmation it means that the earlier try went through. Before each request the kit
  notes the token it sends in local storage (`pg_sign_out_unconfirmed_v1`); the note goes
  once the store confirmed or refused (a status below 500) that try. A store that answers
  no `cart`, or an empty body, is an older one that moves no cart: the token goes.
- **Other tabs and restored pages.** A confirmed sign-out writes `pg_signed_out_at_v1` to
  local storage. Another open tab that shows a signed-in customer, on a page that reads the
  session (a purchase panel or `useCustomerSession()`), forgets them and reloads. A page
  restored from the back-forward cache that shows a customer reads the session again, and
  reloads when that customer is no longer the one signed in. A tab left open while the
  customer signs out on the store's own pages is not told.
- **The customer's own prices** (`showCustomerPrices: true` in the `storefrontApi`
  value all islands share; the first island that starts the session read settles it for the page, and
  `customPricesEnabled: true` in the session answer, which is the winery's switch; without
  either none of this applies, and without the first no price waits for the session). The page hides them, in the
  purchase panel, the list cards and the kit's drawer, the moment it is left or its tab is hidden, so the
  browser keeps a page without them. When it comes back, one session read decides within
  6 s: the same customer, and they return; another or none, or a
  changed switch, and the page reloads; no answer,
  and they say "The price didn't load." with Try again. `customPrices` on the shared session
  is `on`, `away`, `checking` or `failed` meanwhile. A page that stays visible while the
  customer signs out in another tab, on the store's own pages, learns nothing until it is
  hidden and shown again.
- **Prices on list cards.** `useCustomerPrice` reads them with `POST /pricing/base`
  (credentialed, at most 500 sizes in a request), only for a signed-in customer of a winery
  with custom prices. An answer with `signedIn: false` is not used. A size that is missing
  from a good answer didn't load; it is never shown at retail.
- **Left or hidden, the page drops the prices it read**, and doesn't use an answer still
  under way: somebody else may have been signed in when it was given. This goes for the list
  cards, the purchase panel and `useCustomerCommerce` (with their availability and
  memberships), and the cart. The cart keeps its items, quantities and unsaved changes; its
  lines have a `priceStatus`, and its subtotal, quote and promotion amounts are gone. Each
  is read once more when the same customer is known, the cart after a change still under
  way. A site that passes `customerContextApi` keeps what `useCustomerCommerce` read.
- **A page that has signed out sends nothing further and holds nothing of the customer until
  it reloads.** The displayed cart is empty, the purchase panels and the product cards' read
  drop the customer's prices, availability and memberships, and a panel shows a signed-out
  visitor and the public price. From the store's 2xx until the document unloads, the kit sends no request
  that carries the store's cookies or the cart token (no session read, purchase-context
  read, product-card read or cart request), no answer to one of those still in flight
  changes anything, and the kit leaves cart token storage alone: no token is written back
  (the exported `createLocalStorageCartTokenStorage()` drops its writes too), and a late
  `404` or rejected-token `401` to a cart request clears nothing, since another tab may
  have saved a new cart's token under the same key. A cart write or checkout the visitor
  starts (an add, a quantity change, a removal, checkout) reloads the page for them, once,
  and rejects with `CartRequestError` code `signed_out`; a refresh, a quote or any other
  background call does nothing and does not reload, and a `CartRuntime` remount or
  configuration change changes nothing. Every session store on the page, the shared one
  and any made with `createCustomerSessionStore()`, reads `anonymous` from that moment,
  so the account link shows the visitor signed out.
  The one answer still applied is the public product read a panel makes on mount: it
  carries no cart token and, when the page and the store are different origins (the
  documented setup), none of the store's cookies (it uses fetch's default
  `credentials: 'same-origin'`, so a page served from the store's own origin would send
  them). This matters for a document the navigation does not replace (the target answers
  `204`, or the visitor stops it): it works again after a reload, and it reloads if it is
  restored from the back-forward cache. Calling `signOut()` again on it sends nothing and
  reloads or navigates again. It is one in-memory fact on the page, set at the 2xx (or
  when another tab tells of its own) and never cleared, that every kit store honours. Its scope is the kit's background requests, applied answers and token writes. A
  navigation the visitor starts is not one of them: signing in from the account link
  (`signIn()`, or the auth client's `startLogin()`) goes to the store's sign-in as usual,
  and is how the page recovers; the reload a cart action starts is the other.
- **A site-supplied `tokenStorage` must not throw.** If one does during a sign-out, the
  sign-out still completes and the error is reported (`console.error`), but that storage
  may keep the token, and the next page load can read the cart it names.
- **A rejected sign-out changed nothing on the page.** `signOut()` rejects with a
  `CustomerSignOutError` (`status`, `code`); the site shows the shopper that the sign-out
  did not go through ("We couldn't sign you out. Try again."). A rejection with an HTTP
  `status` below 500 means the store refused: the shopper is still signed in. Any other
  (`503 sign_out_unavailable`; a network failure; a redirect, `code` `redirected`; half an
  answer, `code` `incomplete_answer`; no full answer within 6 s,
  `CUSTOMER_SESSION_DEADLINE_MS`, `code` `timeout`) means that it was not confirmed, and
  part or all of it may have happened. Signing out again is safe.
- **A sign-in that ends anywhere else leaves the cart.** Until the platform owns it, a
  sign-in that ends other than through the site's own sign-out (a sign-out on the store, an
  expiry) leaves the cart the browser already holds: its token
  stays in storage and the next page load reads that cart. (The platform change that closes
  this: a cart a customer's request touched belongs to that customer, and an anonymous
  request with its token gets a fresh cart.)
- **Product cards follow the store's cookies, not the session read.** The shared commerce
  read for product cards (`customerCommerceStore`) is sent with cookies whatever the
  session read answered (until this page signs out, above). So when the session read fails and that read succeeds, a
  signed-in customer's cards reflect their own access while the panel shows them signed
  out. No other visitor's data is involved.
- Nothing blocks page render on auth.

**0.7.x sites until they move.** Sites built on 0.7.x hold a code-exchange session in their
own HttpOnly cookie, with `/api/auth/*` and `/api/store/*` routes and the store's secret key
as `PRIVATE_PG_SECRET`. That is not how a site is built any more; it is documented here only
because those sites still run it. Their props keep 0.7.2's behaviour exactly: `CartRuntime`
given `customerContextApi` sends cart requests with `credentials: 'omit'`; a panel given
`session` never reads the store's session, and a panel given `customerContextApi` without
`session` reads none on the retail lens but, on the allocation lens, still reads its own
platform session from the store (as 0.7.1 did; below). `customerContextApi` on
`CartRuntime` is the only switch for the cart: the runtime cannot see a panel's props, so
a site that passes only `session` to its panels sends cart requests with the store's
cookies, and the page logs one `console.warn` naming the fix. The kit's `customer-auth`
exports stay, each marked `@deprecated`. The 0.7.x flow, for those sites:

- **Start login:** every sign-in link is the site's own `/api/auth/login`, reached by
  top-level navigation (not fetch, and never prefetched). The endpoint mints a CSRF nonce
  and redirects to `{API}/auth/login?return_to={callback}&key={publishableKey}&response_type=code`
  (`getAuthorizationUrl`). `{callback}` is a bare URL with no query of its own. The site's
  own `return_to` must carry stored UTM (see §3) so attribution survives the round trip.
- **Callback:** after OTP the store redirects to `{callback}?code={code}&status=success`.
  The callback rejects a failure (`readCallbackError`), then exchanges the code server-side:
  `POST {API}/auth/token` with `Authorization: Bearer {secret key}` and
  `{ grantType: 'authorizationCode', code }`. The secret key (`pgsk`) is required and the
  publishable key is rejected. The response is `{ accessToken, expiresAtEpochMs, refreshToken }`
  with no customer object: the display identity is decoded from the access JWT, for the
  account UI only and never for authorization.
- **Session storage:** `sealSession` seals the token bundle with AES-256-GCM, keyed from a
  site secret, into the site's own HttpOnly cookie. `unsealSession` reads it back; a tampered
  or undecryptable cookie is no session.
- **Session read:** the browser client (`createSessionAuthClient`) calls `GET /api/auth/session`
  with `credentials: 'same-origin'` → `{ status: 'authenticated', customer: { id, firstName?, email? } }`
  or `{ status: 'anonymous' }`.
- **Refresh:** server-side only. Within 60 seconds of expiry the session endpoint calls
  `POST {API}/auth/token` with `{ grantType: 'refreshToken', refreshToken }` and reseals the
  cookie. A browser-initiated refresh is a session re-read.
- **Customer-scoped reads:** credentialed commerce reads go through the same-origin
  `/api/store/*` proxy, which attaches `getServerHeaders({ customerToken })`: the secret key
  as `Authorization: Bearer` and the access token as `x-customer-token`. Pass that proxy as
  `customerContextApi` on `CartRuntime`; the cart adapter keeps its direct base.
- **Signed-in state for the panel.** On a code-exchange session the platform's own session
  endpoint never sees the customer, so the site supplies the fact: `usePurchasePanel` /
  `PurchasePanel` take `session: { status: 'pending' | 'anonymous' | 'authenticated' }`
  (from the site's one session read per document), and `customerContextApi` (the
  same-origin proxy) for the purchase-context read. When `session` is provided it is the
  only source of "signed in" on both lenses (the allocation lens's direct platform
  session read is skipped) and the purchase-context read waits until it is not `pending`.
  A panel given `customerContextApi` without `session` behaves as 0.7.1 did: a retail
  denial stays `unavailable`, there is no sign-in action, and the allocation lens reads its
  own platform session. (A panel given neither follows the shared read, above.) The
  contract for `session`:
  - it SETTLES: the status goes `pending` -> `anonymous` | `authenticated`. A session read
    that fails is `anonymous`; the kit has no timeout, so a status that stays `pending`
    keeps the buy button pending and never reads;
  - supply it from the first render or never (adding or removing it after mount is
    unsupported);
  - it settles ONCE per mounted panel. A site whose visitor can change without a
    document load remounts the panel (a React `key` on the visitor). The panel freezes the
    first settled status and does not recover if the supplied status changes later: it
    logs one `console.error` naming this contract;
  - nothing visitor-scoped is read or shown before it settles. The purchase-context read
    waits for it, and the buy button stays pending until the session AND the first read
    have settled (a failed or rejected read, or one that has not answered within 6 s, then
    fails open and is logged: the platform still refuses the cart add);
  - `signInHref` takes effect only with `session`, and only once the status is `anonymous`.
  The pure core's opt-in is its own input, `visitor: 'anonymous' | 'signed-in'`, derived by
  the hook from the settled `session`; `isAuthenticated` keeps its 0.7.1 meaning (the
  allocation ladder), and a view built without `visitor` has exactly 0.7.1's keys.
  The read depends on the config's base URL and publishable key by value, so a caller may
  build `storefrontApi` / `customerContextApi` inline. A site that reads its session once per
  document changes the session only through full-document navigations; a site whose visitor
  can change without one remounts the panel with a React `key` on the visitor.
  In `PurchasePanel.States`, the retail `membersOnly` / `notAllocated` renderers are
  required from 0.8.0, as for every reachable state (§4): a retail `States` without them
  does not compile, and there is no fallback to the `unavailable` renderer.
- **Logout:** `POST /api/auth/logout` clears the session and returns the anonymous view.
- `/sign-in` is the page a failed round trip lands on, not the entry point.
- Any auth error degrades silently to anonymous — never block page render on auth.
- The secret key is a runtime server secret (`PRIVATE_PG_SECRET`), never a build variable
  or a `PUBLIC_` value.

**Reference:** `packages/store-kit/src/storefront-api/customer-session-store.ts`,
`packages/store-kit/src/react/use-customer-session.ts`,
`packages/store-kit/src/storefront-api/page-sign-out.ts`,
`packages/store-kit/src/cart/cart-token-sign-out.ts`; 0.7.x sites:
`packages/store-kit/src/customer-auth/` (deprecated), `src/pages/api/auth/`,
`src/pages/api/store/[...path].ts`

---

## 8. Header: Login State + Cart Indicator (Required)

- Header/nav renders **anonymous by default** (SSR), then a client island reads the page's
  shared session (`useCustomerSession()`, §7; it adds no request of its own) and
  progressively upgrades:
  - Elements tagged `data-auth-signin-label` swap text "SIGN IN" → "ACCOUNT" (and aria-label).
  - Elements tagged `data-auth-anonymous-only` (e.g., "Create Account") are hidden.
  - Applies across all nav surfaces: desktop nav, mobile menu, mobile tab bar.
- **Cart indicator:** hydrated island in the header showing item count badge (capped display
  at "99+"); subscribes to the cart store; click opens the sidebar.
- A session read that fails (`unknown`) leaves the default anonymous header — no errors
  surfaced. A sign-out that fails is different: it changed nothing on the page, so the
  header says the sign-out did not go through and keeps the button (§7).

**Reference:** `src/components/NavBar.astro`, `src/components/cart/<Brand>HeaderCartIndicator.tsx`

---

## 9. Storefront API Contract (Required)

**Endpoints** (base = `PUBLIC_PG_STOREFRONT_API_URL`)

```
POST   /carts                        create anonymous cart → { cartToken, draftId }
GET    /carts/current                read cart (X-Cart-Token); flat `items`, bundle wines are
                                     `kind: "component"` items under their bundle (see §5)
POST   /carts/current/items          add { productVariationId, quantity }; a configured bundle adds
                                     configuration { choices, modifierIds } + expectedUnitPriceCents;
                                     a gift card is { kind: "gift_card", productId, amountCents,
                                     recipientEmail, message?, idempotencyKey } → { itemId, … }
PATCH  /carts/current/items/:id      update { quantity }
DELETE /carts/current/items/:id      remove line (a component item answers 400
                                     `component_line_fixed`; the kit never targets one)
GET    /carts/saved                  items in the signed-in customer's own cart on the store
                                     (credentialed; `X-Cart-Token` when there is one) → { itemCount }
POST   /checkout/session             start checkout { attribution? } → { checkoutUrl, sessionId }
GET    /products/:slug               product + variations + prices
POST   /pricing/base                 prices before promotions, for list cards (credentialed)
POST   /purchase-context             pricing + customer availability + memberships (credentialed PDP read)
POST   /pricing/preview              promotion-evaluated customer pricing (credentialed)
POST   /availability/customer        per-variation availability status + limits (credentialed)
GET    /memberships                  non-cancelled club memberships (credentialed)
GET    /auth/session                 who is signed in on the store (credentialed; one read per page, §7)
GET    /auth/login?return_to=&key=   the store's hosted sign-in (top-level navigation, not fetch)
POST   /auth/logout                  end the sign-in on the store (credentialed) → 2xx, or
                                     503 sign_out_unavailable having changed nothing
POST   /auth/refresh                 renew an expired access cookie (credentialed; only after a
                                     `401 token_expired`, which today's platform can answer)
GET    /auth/login?return_to=&key=&response_type=code   0.7.x sites: hosted OTP, code mode
POST   /auth/token                   0.7.x sites: code exchange + refresh (site server, secret key only)
```

**Headers**
- Browser: `X-Publishable-Key`, `Accept: application/json`, `credentials: 'include'` (the
  store's sign-in cookies); cart identity via `X-Cart-Token`.
- Site server (0.7.x sites only): `Authorization: Bearer {secret key}`; customer scope via
  `x-customer-token`.

**Error code mapping** (normalized `CartErrorCode`, with `{ code, message, status?, recoverable? }`)

| API condition | Code |
|---|---|
| 401 | `authentication_required` |
| 403 | `item_unavailable` |
| 404 | `cart_unavailable` |
| `data.reason: exceeds_limit` (carries `data.quantityLimit`) | `allocation_exceeded` |
| `data.reason: insufficient_stock` or `out_of_stock` | `item_unavailable` |
| `data.reason: invalid_request` | `invalid_quantity` |
| `data.reason: invalid_input` (carries `data.issues`) | `invalid_input` |
| `data.reason: not_offered` (carries `data.cause`) | `item_unavailable` |
| `data.reason: price_changed` (carries `data.unitPriceCents`; the platform no longer sends it) | `price_changed` |
| `data.reason: configuration_required` or `configuration_refused` (carries `data.refusal`) | `configuration_refused` |
| `data.reason: gift_card_not_found`, `gift_card_amount_not_offered`, `gift_card_requires_gift_line` or `idempotency_key_reused` | `gift_card_refused` |
| `data.reason: quantity_fixed` (a gift card) | `quantity_fixed` |
| `data.reason: component_line_fixed` (PATCH/DELETE on a bundle's component item) | `quantity_fixed`: the kit only holds the bundle line, so it never sends this; if it arrives, the platform's message ("Change or remove the bundle instead.") shows verbatim |
| `data.reason: ticket_sales_not_open`, `ticket_sales_closed`, `ticket_sold_out`, `ticket_not_listed` or `ticket_not_enough_seats` (checkout and bulk refusals also carry `data.itemIds`) | `ticket_refused` |
| checkout 4xx / validation failure | `checkout_unavailable` |
| network/other | `cart_request_failed` |

Every refused cart write (400, the 403 `restricted`, the 409 checkout lock) also carries
`refusal` on the error payload: a `CartRefusal` tagged by the platform's `data.reason`
with that reason's data (`unrecognized` for one the kit does not know, never a guess).
The message shown is always the platform's `message`, as given.

4xx bodies carry a machine-readable `data.reason` — map it exactly (table above); a
message-substring fallback (stock/quantity/limit keywords) is retained only for
transition. `exceeds_limit` also includes `data.quantityLimit { limit, redeemed,
available }`, surfaced on the normalized error payload so the PDP stepper can cap
quantity client-side. Zod-validation failures are non-recoverable
(`recoverable: false`); everything else defaults to recoverable.

---

## 10. Wine Club (Optional — ship if brand has a club)

- CMS-managed club page (e.g., `/clubs`): benefits, how-it-works steps, Join CTA.
- **No in-site signup:** the Join CTA links to `{store origin}/clubs`. Membership, billing,
  and club pricing are the store's responsibility. There is no static `clubPrice` field on
  products — member pricing on product pages is promotion evaluation via
  the pricing block in `POST /purchase-context` (or `POST /pricing/preview` for
  narrower callers; see §4 and `docs/storefront-api-pdp-modifications.md`).

**Reference:** `src/pages/clubs.astro`, `src/lib/site.ts`

---

## 11. CMS Page Model, Navigation, and Site Settings (Required)

Every site has CMS-managed site identity, navigation, SEO metadata, and the page documents
needed for its active information architecture. Route names and page composition vary by
brand, but the source-of-truth split is standard: content in Sanity, commerce facts in the
storefront API, route constants in code.

**Site-wide documents**
- `siteSettings`: site name, tagline, logos, social links, contact email/phone, address,
  hours or hours line, default SEO fields, default share image, and Twitter/X handle.
- `navigation`: main navigation and footer navigation arrays using explicit internal or
  external links. Only implemented routes may be linked; external links must declare whether
  they open in a new tab.
- `seo` object: `metaTitle`, `metaDescription`, `ogImage`, `noIndex`. Values are rendered
  1:1; fallback/default composition is materialized in content or seed/backfill scripts, not
  guessed at render time.

**Page documents**
- Required baseline: homepage, wines/acquire listing, wine detail content, privacy, sign-in,
  404, robots, and sitemap.
- Brand-model pages: story/about, visit/tasting-room, contact/connect, wine club, waiting
  list, library/archive, ranch/hospitality, and events. Ship the pages that match the brand's
  active routes; do not add placeholder nav items for routes not implemented in code.
- Page documents carry brand copy, images with alt text, Portable Text bodies where needed,
  CTA labels/URLs, success/error copy for forms, and page-level SEO.

**Behavior**
- Base layout fetches `siteSettings` + `navigation` and renders header, mobile nav, footer,
  cart runtime, UTM capture, SEO head, and preview indicator.
- Missing optional CMS fields render as absent UI, not placeholder copy. Missing required
  launch content is a content QA issue, not a runtime exception.
- Per-brand route constants own canonical paths, sitemap static paths, and legacy redirects.

**Reference:** `schemas/siteSettings.ts`, `schemas/navigation.ts`, `schemas/pages/*`,
`src/layouts/BaseLayout.astro`, `src/lib/site.ts`

---

## 12. SEO, Indexing, Structured Data, and Preview (Required)

- The `<head>` renders CMS SEO values 1:1: title, description, `noIndex`, Open Graph,
  Twitter card, canonical URL, and page-supplied JSON-LD.
- Canonical URLs and `og:url` must strip tracking/click params (`utm_*`, `_gl`, `gclid`,
  `gbraid`, `wbraid`, `fbclid`, `msclkid`, `mc_cid`, `mc_eid`, `igshid`). Attribution is
  captured by §3, never leaked into canonical/share URLs.
- Site settings generate `Winery` and `WebSite` JSON-LD. Specialized pages add structured
  data at the page layer: wines add `Product` + breadcrumb JSON-LD; events add `Event` +
  breadcrumb JSON-LD.
- `robots.txt` allows indexing and points at `/sitemap.xml`.
- `sitemap.xml` includes all static routes configured for the site plus non-hidden Sanity
  wine/event detail pages. Hidden content is excluded. Event index routes may stay out of
  the sitemap until at least one event is authored.
- **Sold-out / unavailable detail pages stay linked and indexed.** A product or event being
  sold out (or otherwise unpurchasable) mutes its price/CTA but must never drop the
  list-card link to its detail page, remove the page from the sitemap, or `noIndex` it —
  only `hidden` does that. The winery's own product page must stay internally linked and
  crawlable so it ranks when someone searches for that wine, rather than ceding the result
  to a marketplace (e.g. wine.com). A sold-out state is a display change, not a delisting.
- Preview mode enables Sanity Visual Editing and a visible preview indicator without
  changing the public render for non-preview requests.

**Reference:** `src/components/SEOHead.astro`, `src/lib/seo/structured-data.ts`,
`src/pages/robots.txt.ts`, `src/pages/sitemap.xml.ts`, `src/components/PreviewModeIndicator.astro`

---

## 13. Events + Ticketed Experiences (Optional — ship if brand has events)

Events are a standard winery feature: dinners, pickup parties, tastings, collaborations,
release parties, and club/member gatherings. A site can market an event without selling
tickets, link to an external ticket host, or sell a Bonafide event's tickets on-site through
the kit's ticket panel and the same cart as wine.

**Content model**
- `eventsPage`: SEO, heading, intro.
- `event`: internal name, display name, slug, image + alt, `eventDate`, optional `endDate`,
  location, status (`upcoming` / `past` / `hidden`), optional `sortOrder`, short
  description, Portable Text details, price label, optional numeric price, optional
  `storefrontProductSlug`, optional `externalTicketUrl`, optional `ticketCtaLabel`,
  editorial `soldOut`, and SEO.
- Event date/time rendering must use the site's configured IANA time zone; Cloudflare
  Workers may run outside the winery's local zone.

**Listing behavior**
- `/events` lists all non-hidden events, partitioned into upcoming and past. Upcoming/past is
  derived from the end date/date, with explicit status override; past events render most
  recent first.
- `hidden` suppresses the event from listings, detail fetches, and sitemap entries.
- Manual `sortOrder` wins before date ordering for upcoming events.
- List cards may show editorial sold-out only when no storefront product is linked. If a
  storefront product is linked, live store availability is authoritative. A sold-out card
  still links to the event detail page (§12) — attendees rely on it for details/directions,
  and the page must stay crawlable.

**Detail behavior**
- `/event/[slug]` redirects to the events index when the event does not exist or is hidden.
- **Events kept in Bonafide** (`catalog.listEvents()`): build the page with `eventPageOf`
  and sell the tickets with `EventTickets` from `@bonafide/store-ui/events`. The panel
  decides what to offer from the store's live answer; the ladder below does not apply.
  This holds for a CMS event page too, when the event is in Bonafide: give the panel that
  event, and keep the CMS for the page's text. The purchase panel cannot sell a Bonafide
  event: its product reads as not sold there (`not-sold-here`, cause `ticket`).
- **Events kept only in the CMS**: CTA resolution ladder:
  1. `storefrontProductSlug` names an ordinary product (a tasting sold as merchandise, say):
     render the brand purchase panel with `unitNoun="ticket"` and a CMS display seed; live
     product IDs, SKU, price, and availability come from the storefront API.
  2. No storefront product, not sold out, `externalTicketUrl` present: render an external
     ticket/RSVP link with `rel="noopener noreferrer"`.
  3. No storefront product and `soldOut`: render sold-out status and a muted display price.
  4. No purchase path: render event content and any display price without a CTA.
- Event detail pages emit `Event` JSON-LD and breadcrumb JSON-LD using UTM-free canonical
  URLs.

**Reference:** `src/pages/events.astro`, `src/pages/event/[slug].astro`,
`schemas/event.ts`, `src/lib/event-display.ts`

---

## 14. Lead Capture (Optional — ship if brand has a capture surface)

Newsletter, contact/connect, and waiting-list forms are first-class marketing surfaces.
They must be validated and attributable even when the final delivery provider is not
decided at build time.

**Behavior**
- Forms post JSON to same-origin Astro API routes; invalid JSON or schema failures return
  400 with a short machine-readable or display-safe message.
- Submissions include stored UTM params from §3 when available.
- Provider secrets are server-only. Missing provider config fails fast at startup/build
  for any form that is rendered as active. A temporary logging/no-op provider is allowed
  only when it is explicitly configured as the provider for a pre-launch site; it must
  still return a clear success or `not_configured` response and log loudly.
- Provider failures distinguish permanent rejection from retryable/provider errors where the
  provider exposes enough status to know.
- Successful responses must not expose provider internals or secrets.

**Current form models**
- Newsletter: first name, last name, email, UTM.
- Contact/connect inquiry: first name, last name, email, optional message, UTM.
- Allocation waiting list: email, optional first name, optional last name, optional referral
  ("Who can we thank?"), UTM. Mailchimp delivery uses server-side upsert and merge fields
  for referral and campaign attribution.

**Reference:** `src/pages/api/newsletter.ts`, `src/pages/api/connect.ts`,
`src/pages/api/waitlist.ts`, `src/lib/forms/*`, `src/lib/waitlist/submission.ts`

---

## 15. Announcements (Required)

Every winery needs timely, low-friction announcements: release windows, pickup parties,
tasting-room closures, weather/shipping holds, holiday deadlines, new events, and club
updates. This is required platform capability even when a launch has no active
announcement.

**Content model**
- CMS-managed announcements with: title or short message, optional body, optional CTA label
  + URL, placement (`global` at minimum; page-specific placements optional), severity/style
  (`standard`, `urgent`, `success`), `startsAt`, `endsAt`, `priority`, `dismissible`, and
  enabled/disabled status.
- Announcements are brand content, not commerce truth. They may link to products, events,
  clubs, or the store, but prices, inventory, eligibility, and checkout availability still
  come from the storefront API.

**Behavior**
- Zero active announcements renders nothing.
- Active announcements are selected by enabled status, schedule window, and priority. Schedule
  evaluation uses the site's configured time zone.
- The global announcement renders on every public page above or within the header without
  blocking navigation, auth upgrade, cart hydration, or preview mode.
- Dismissible announcements persist dismissal per announcement ID in localStorage using a
  `{brand}_announcement_dismissed_v1`-style key. Non-dismissible urgent announcements stay
  visible until disabled or expired.
- Announcement links use normal internal/external link rules; external links declare new-tab
  behavior and never receive secrets.

**Reference:** no shared implementation yet. The closest shipped precursor is a homepage
`hero.announcement` field; the cross-site model above is the standard.

---

## 16. Maintenance Rules

1. **Same-PR rule:** any change to a site feature on any winery site updates this doc in
   the same PR.
2. Keep this doc at the **requirements/contract level** — behavior, param names, endpoints,
   error codes. Implementation detail lives in the reference repo and feature decision
   records (e.g., `docs/storefront-api-pdp-modifications.md`).
3. Brand-specific values never appear outside §1 and "Reference" lines — use `{brand}` /
  `{store origin}` placeholders everywhere else.
