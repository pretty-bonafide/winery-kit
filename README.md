# winery-kit

Shared libraries, components, and docs for Pretty Good winery websites. This is
the breakout home for everything that was previously forked verbatim across the
per-winery site repos.

## What lives here

| Path | Purpose |
|------|---------|
| `packages/store-kit` | `@bonafide/store-kit` — Storefront API clients (products, auth, customer context), cart store + adapters, the unified PDP purchase-panel state machine (retail + allocation lenses), UTM attribution, top-of-funnel analytics (Amplitude), and headless React components/hooks |
| `packages/store-ui` | `@bonafide/store-ui` — presentational components over the headless hooks (PurchasePanel). Structure + behavior shared; ALL visual styling injected per-brand via `classes` slot maps. `react` and `@bonafide/store-kit` are PEERS so the site's cart-store singleton is shared — never list them as deps |
| `docs/` | Canonical cross-site docs: `winery-store-requirements.md`, `storefront-api-pdp-modifications.md` (the Storefront API wire contract), product page architecture, themeable component conventions |
| `PLAYBOOK.md` | The end-to-end playbook for onboarding a new winery website |

## Principles

- **Headless by design.** The kit owns behavior — state machines, data
  fetching, cart orchestration (`usePurchasePanel`, `useCartStore`, …) — and
  never renders brand markup. Each winery keeps its own presentation layer
  (panel layouts, buttons, type, spacing) over the same hooks, because display
  requirements differ per brand (e.g. a stacked full-width add-to-cart vs an
  inline price bar — same hook, different JSX).
- **Functional core, imperative shell.** The kit is pure/parameterized: it never
  reads `import.meta.env` or hardcodes a brand. Each site keeps a thin shell
  (`src/lib/storefront-api/config.ts`) that reads its env and injects config.
- **Lenses, not forks.** Commerce differences between wineries are modeled as
  configuration (`lens: 'retail' | 'allocation'`, waitlist hrefs, unit nouns),
  not divergent copies of the state machine.
- **Required config fails fast.** Missing commerce config is a provisioning error,
  not a runtime mode. Runtime commerce-data failures degrade to designed
  anonymous/unavailable states.

## Consuming from a site repo

Sites install the kit from npm:

```jsonc
// package.json
"dependencies": {
  "@bonafide/store-kit": "^0.22.1",
  "@bonafide/store-ui": "^0.22.1"
}
```

Releases up to 0.10.0 were GitHub Release tarballs named
`@pretty-good/storefront-kit` and `@pretty-good/winery-ui`, and some sites still
point at a sibling checkout with a `file:` dependency. 0.11.0 published the
packages as `@bonafide/storefront-kit` and `@bonafide/winery-ui`, and 0.12.0 and
0.13.0 as `@bonafide/storefront-kit` and `@bonafide/store-ui`. See
[`docs/releasing.md`](docs/releasing.md) for how to cut a release, install,
upgrade and develop against a local kit, and `CHANGELOG.md` 0.14.0 for moving a
site to the npm packages.

### Keeping `dist/` fresh in dev

Sites consume the kit as built `dist/`, not source. So **editing kit `src/`
without rebuilding leaves a site running against stale `dist/`.** The failure is
nastier than a missed change: a stale/rebuilt dist churns the consuming site's
Vite **optimized-deps** hash, so an already-served island chunk imports
`…/.vite/deps/@bonafide_store-ui.js?v=<old-hash>` which now **404s**. The
dynamic import fails, the React island never hydrates, and any SSR-rendered
button silently does nothing (this is exactly how the PDP "add to cart" went
inert). Console shows: `Failed to fetch dynamically imported module`.

- **Watch (preferred):** `cd winery-kit && pnpm build:watch`, so `src/` edits
  recompile `dist/` and the site's HMR picks them up.
- **Unblock a stuck session:** rebuild the kit (`pnpm build`) and/or clear the
  site's optimizer cache, then restart its dev server:
  `rm -rf <site>/node_modules/.vite`.

## Commands

```bash
pnpm build   # build all packages (tsc)
pnpm test    # run all package tests (vitest)
pnpm check   # biome lint + format check
pnpm docs:check # cross-repo docs and story-contract checks
```

## Documentation

The documentation model is layered:

- `RULES.md` — invariants every winery site must obey.
- `PLAYBOOK.md` — repeatable onboarding/build/launch process.
- `docs/winery-store-requirements.md` — canonical commerce contract.
- `docs/documentation-strategy.md` — docs lifecycle and ownership rules.
- `docs/releasing.md` — cutting releases and installing them in a site.
- `CHANGELOG.md` — what each release changes, and what a site must do to take it.

## Storybook

`packages/store-kit` ships a React Storybook for the kit's presentational
components (currently `CartSidebar`). It's a React-Vite Storybook — the right
home for these React components, since the *sites'* Storybook is Astro-SSR and
can't render the kit's React islands.

```bash
cd packages/store-kit
pnpm storybook        # dev server on :6066
pnpm build-storybook  # static build → storybook-static/ (gitignored)
```

Stories live outside `src/` (in `stories/`) so they're never compiled into
`dist`. `CartSidebar.stories.tsx` covers every state (empty, discounted,
wishlist mix, wishlist-only, bundle, gift card and configured bundle, processing, error) and renders the pure
`CartSidebarView`, so no cart store is needed. Flip the `themeName` control — or
open a `Theme…` story — to preview any state across the reference themes in
`src/react/cart-sidebar-example-themes.ts` (`noir`, `cellar`, `terracotta`,
`ledger`). Those are **prototyping presets, not the production site themes** —
copy one into a new site's `CartSidebarTheme` and retune.

`packages/store-ui` has its own Storybook for `PurchasePanel`:

```bash
cd packages/store-ui
pnpm storybook        # dev server on :6067
pnpm build-storybook  # static build → storybook-static/ (gitignored)
```

Its stories render the real panel against a mocked Storefront API (a scripted
`fetch` for `/products`, `/auth/session` and `/purchase-context`, plus an
in-memory cart adapter), so there are no live calls. `PurchasePanel/Retail lens`
and `PurchasePanel/Allocation lens` cover every purchase state of each lens.
Controls switch between the pre-assembled panel and `Root` + parts, between two
example looks (`cellar`, `noir`: story presets, not a shipped theme), the mock
latency, and an alternatives link. The fixtures are pure
(`stories/purchase-panel-fixtures.ts`); the harness that installs them is
`stories/purchase-panel-story-harness.tsx`.

**Building the next themeable component?** Follow
[`docs/themeable-component-template.md`](docs/themeable-component-template.md) — the
reusable View/Theme/Storybook conventions, with `CartSidebar` as the worked example.

## Analytics (Amplitude)

`@bonafide/store-kit/analytics` sends a fixed top-of-funnel schema to
the winery's own Amplitude project (one project, one browser API key, per
winery). Purchases and orders are out of scope.

| Event | Fired by | Properties (besides `site` and the acquisition properties below) |
|-------|----------|-----------------------------------------------|
| `page_viewed` | the site, via `trackPageView()` | `path` (no query string) |
| `product_viewed` | `usePurchasePanel` (PDP) or `usePurchaseAction` (product card), once per mount, when its product has resolved and half of the `viewRef` element has been on screen | `surface` (`page` from the panel, `card` from a card), `product_slug`, `product_name`, `price_cents` |
| `product_added_to_cart` | `useAddToCart`, after a successful add | `product_slug`, `product_name`, `price_cents`, `quantity` |
| `checkout_started` | `useCartSidebar().checkout` (the `CartSidebar` button) | `cart_item_count`, `cart_subtotal_cents` |
| `store_link_clicked` | `trackStoreLinkClicks()`, when the visitor clicks a link to the store (see [Store link clicks](#store-link-clicks-trackstorelinkclicks)) | `destination` (`club_join`, `shop`, `account`, `reservation`, `gift_card` or `other`), `link_path` (the store URL's path), `path` (the current page's path) |

Money is always integer cents. `price_cents` and `cart_subtotal_cents` are
before promotions, also for a member. On `product_added_to_cart` and
`checkout_started` they are this customer's own price where they have one. A gift card's
`price_cents` is its amount. `cart_subtotal_cents` is left out while an amount in the
cart isn't known.

Every event also carries the visitor's stored last-touch acquisition from
`captureUtmFromLocation` (see [UTM attribution and referrer](#utm-attribution-and-referrer-utm)),
reported unchanged (RULES.md §3):

| Property | When | Value |
|----------|------|-------|
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` | the touch had that UTM | as captured |
| `referrer_domain` | the touch had an external referrer | its hostname only, without a leading `www.`: `google.com`, `instagram.com`, but `l.instagram.com` and `news.google.com` (never a full URL) |
| `click_id_type` | the landing URL had an ad click ID | `google` (`gclid`, `gbraid`, `wbraid`), `microsoft` (`msclkid`), `meta` (`fbclid`) or `tiktok` (`ttclid`); the ID itself is never stored or sent |
| `landing_path` | the visitor's landing is known (including direct visitors) | the path of the page that started the touch, e.g. `/wines/cab-2022` (no query or hash) |
| `channel` | always | `paid`, `email`, `social`, `search`, `referral`, `campaign` or `direct` |

`channel` comes from `classifyChannel` (`/utm`). The first rule that matches wins:

1. a `utm_medium` (case-insensitive) that names a channel, from the table below;
2. an ad click ID: `google`, `microsoft` or `tiktok` is `paid`, `meta` is
   `social` (Meta adds `fbclid` to organic links too, so it doesn't prove an ad);
3. any other UTM (an unknown `utm_medium`, or UTMs without one) is `campaign`;
4. the referrer hostname, from the table below;
5. nothing at all is `direct`.

So `?gclid=…` from `google.com` with no UTMs is `paid`, `?fbclid=…` with no
referrer is `social`, and `?utm_medium=email&gclid=…` is `email`.

| `channel` | From `utm_medium` (rule 1) | From the referrer hostname and its subdomains (rule 4) |
|-----------|----------------------------|---------------------------------------------------------|
| `paid` | `cpc`, `ppc`, `paid*` (`paidsocial`, `paid_social`, …), `display`, `cpm` | — |
| `email` | `email`, `e-mail`, `newsletter` | webmail: `mail.google.com`, `outlook.live.com`, `outlook.office.com`, `mail.yahoo.com` |
| `social` | `social`, `social-media`, `organic_social` | `facebook.com`, `instagram.com`, `t.co`, `x.com`, `twitter.com`, `linkedin.com`, `lnkd.in`, `pinterest.*`, `pin.it`, `reddit.com`, `tiktok.com`, `youtube.com`, `threads.net`, `bsky.app` |
| `search` | `organic` | `google.*`, `bing.com`, `duckduckgo.com`, `yahoo.*`, `ecosia.org`, `baidu.com`, `yandex.*`, `search.brave.com`, `startpage.com` |
| `referral` | `referral` | any other external site |

`brand.*` matches the brand under a short country or generic suffix
(`google.co.uk`, `yahoo.co.jp`), not `google.example.com`. The lists are data
in `src/utm/channel.ts`.

`product_viewed` counts wines the visitor saw, not panels or cards that
mounted: a one-page site mounts every wine's panel on load, and a shop page
mounts every card. Attach the hook's `viewRef` to the element that shows the
wine: the panel (store-ui's `PurchasePanelRoot` does this for you) or the
whole card, not just its button. A card's view waits for its `input`; a panel's
waits for the product read. Anything with nothing attached reports no views,
so a shop card that never attaches `viewRef` drops out of the funnel at
`product_viewed` even when it adds to cart.

1. Install the optional peer in the site: `pnpm add @amplitude/analytics-browser`.
   Sites that never import `/analytics` don't need it and ship none of it.
2. Initialize in the site layout's `<head>`, so it runs before islands emit
   (events tracked before `initAnalytics` is called are dropped; events tracked
   while the SDK loads are queued):

   ```astro
   <script>
     import { initAnalytics, trackPageView } from '@bonafide/store-kit/analytics';

     void initAnalytics({ apiKey: import.meta.env.PUBLIC_AMPLITUDE_API_KEY, site: 'example' });
     // Client Router sites: astro:page-load fires on the first load and every
     // navigation. Without the Client Router, call trackPageView() once instead.
     document.addEventListener('astro:page-load', trackPageView);
   </script>
   ```

An unset `PUBLIC_AMPLITUDE_API_KEY` turns analytics off (every `track` is a
no-op); a key set to an empty string throws, because that is a provisioning
mistake. The SDK starts cookie-light: autocapture and remote config off,
identity in localStorage, no IP address on events. A failed SDK load warns once
and drops events; analytics never breaks commerce.

### Store link clicks (`trackStoreLinkClicks`)

`store_link_clicked` measures the hand-off to the store from links (club joins,
the shop, account, reservations, gift cards), which the cart's
`checkout_started` doesn't cover. Install it once, next to `initAnalytics`,
with the store origin(s), as for `forwardUtmToLinks`:

```astro
<script>
  import { initAnalytics, trackPageView, trackStoreLinkClicks } from '@bonafide/store-kit/analytics';

  void initAnalytics({ apiKey: import.meta.env.PUBLIC_AMPLITUDE_API_KEY, site: 'example', serverUrl: '/api/e' });
  trackStoreLinkClicks({ origins: import.meta.env.PUBLIC_STORE_ORIGIN });
  document.addEventListener('astro:page-load', trackPageView);
</script>
```

Then say what each store link opens with `data-store-destination`:

```html
<a href="https://store.example.com/clubs/reserve/join" data-store-destination="club_join">Join</a>
```

| `data-store-destination` | For links to |
|--------------------------|--------------|
| `club_join` | a club's join flow |
| `shop` | the store's shop or a product |
| `account` | sign-in or the member account |
| `reservation` | booking a tasting or visit |
| `gift_card` | buying a gift card |
| anything else, or none | reported as `other` |

- **What counts.** A link counts when its `href` resolves to one of `origins`
  (exact origin: scheme, host and port). `link_path` is that URL's path only;
  the query (which carries the forwarded UTMs) and hash are dropped.
  Primary clicks count, plain or with Ctrl/⌘/Shift (new tab or window), and so
  do middle clicks (`auxclick`), since each opens the store. Right clicks
  (a menu) and Alt-clicks (a download) don't.
- **One delegated listener**, on `document` in the capture phase: links added
  later count, and a site handler that stops propagation can't hide a click
  (one that cancels the navigation is still counted). It survives Client Router
  swaps, and calling `trackStoreLinkClicks` again (e.g. on every
  `astro:page-load`) installs nothing new; it only replaces the origins.
- **Invalid `origins` throw** (an entry that isn't an http(s) URL, or none at
  all): an unset `PUBLIC_STORE_ORIGIN` is a provisioning mistake.
- **Surviving the navigation.** The SDK batches events for up to a second,
  and the store navigation would cut that short. `store_link_clicked` and
  `checkout_started` are page-exit events: the tracker sends the batch
  immediately after them (`flush()`), and the SDK's fetch transport sends it
  with `keepalive`, so the request completes after the page unloads. The body is
  uncompressed `application/json`, which the `/analytics-proxy` endpoint
  accepts. (The SDK's `beacon` transport would post `text/plain`, which the
  proxy refuses.) An event tracked before the SDK has loaded waits in the queue
  and can still be lost if the visitor leaves first; a keepalive request over
  16 KB isn't kept alive.

### First-party endpoint (`serverUrl` + `/analytics-proxy`)

Ad and DNS blockers filter `api2.amplitude.com`, so a blocked visitor's events
never arrive. To avoid that, the SDK posts to the site's own origin and a site
endpoint forwards the upload to Amplitude.

`initAnalytics` takes an optional `serverUrl`: a same-origin path (`/api/e`),
resolved against the page's origin, or an absolute `https://` URL. Anything else
throws. Leave it unset to post to Amplitude directly.

`@bonafide/store-kit/analytics-proxy` is server-only and never loads the
SDK. It exports `forwardToAmplitude(request, { serverZone?, fetch? })`, which
posts the body to Amplitude's HTTP V2 API (`api2.amplitude.com`, or
`api.eu.amplitude.com` for `serverZone: 'EU'`) and returns Amplitude's status
and body. The upstream is fixed, so the endpoint can't be used as an open proxy.
Only the JSON body is sent upstream: no cookies, client headers or IP. It adds
the visitor's location and a `traffic_class` to each event (below). It answers
405 (with `Allow: POST`) to other methods, 415 to a body that isn't uncompressed
JSON, 413 to one over Amplitude's 1 MB limit, 400 to invalid JSON, and 502 when
Amplitude can't be reached.

On Astro with the Cloudflare adapter, add an on-demand endpoint:

```ts
// src/pages/api/e.ts
import { forwardToAmplitude } from '@bonafide/store-kit/analytics-proxy';
import type { APIRoute } from 'astro';

export const prerender = false;
export const POST: APIRoute = ({ request }) => forwardToAmplitude(request);
export const ALL: APIRoute = ({ request }) => forwardToAmplitude(request); // 405
```

Then pass `serverUrl: '/api/e'` to `initAnalytics`. Use a neutral path: blocker
lists match words like `analytics`, `amplitude`, `track` or `collect`. Use the
same `serverZone` in both calls.

Location comes from Cloudflare, at city level. Through the endpoint, the upload
request's IP is the Worker's, not the visitor's, so the forwarder adds the
visitor's `country` (English name), `region` and `city` from `request.cf` to each
event that doesn't already have them, and strips any `ip` from events (the SDK
sends none, because `trackingOptions.ipAddress` is false). Coordinates, postal
code and DMA aren't sent. No visitor IP is sent to Amplitude or stored. Amplitude
doesn't document whether these fields win over its own lookup of the request IP,
so check a staging event's location before relying on it.

Every forwarded event also gets a `traffic_class` event property, so dashboards
can exclude bots. The forwarder computes it from `request.cf` and the
`User-Agent` header and always replaces any value the client sent, so a script
can't report itself as `human`. The first rule that matches wins:

| `traffic_class` | When |
|-----------------|------|
| `verified_bot` | Cloudflare marks it a verified bot (`botManagement.verifiedBot`, or a `verifiedBotCategory`) |
| `known_bot` | a Bot Management score from 1 to 29 (only on Enterprise Bot Management zones; a score of 0 means not computed and is ignored) |
| `known_bot` | the user agent names itself a bot, crawler, headless browser or HTTP library (`bot`, `crawl`, `spider`, `HeadlessChrome`, `curl`, `python-requests`, `puppeteer`, `lighthouse`, `facebookexternalhit`, …), or is missing or empty, since every real browser sends one |
| `datacenter` | the visitor's ASN is a major cloud or hosting network (AWS, Google Cloud, Azure, DigitalOcean, Hetzner, OVH, Linode, Vultr, Oracle, Alibaba, Tencent, Scaleway, Contabo, Leaseweb) |
| `human` | none of the above |

Networks that carry real people are deliberately not `datacenter`: Cloudflare
(WARP), Akamai and Fastly (iCloud Private Relay) and Google's main network
(Google Fi). The user agent and ASN themselves are never forwarded, only the
class. The patterns and ASN list are data in `src/analytics-proxy/core.ts`.
Events posted to Amplitude directly (no `serverUrl`) carry no `traffic_class`.

## UTM attribution and referrer (`/utm`)

`captureUtmFromLocation()` runs on every page (the site's `UtmCapture.astro`) and
stores the visitor's **last-touch acquisition** in localStorage: the landing's
`utm_*` params, its **external referrer's hostname**, the **type of ad click
ID** on its URL, and its **path**. `forwardUtmToLinks` carries the stored UTMs
to the store (RULES.md §3), and the cart's checkout records the touch on the
order (below); analytics reports the whole record on every event.

- **A new touch** is a landing with UTMs, an external referrer or an ad click ID
  (`gclid`, `gbraid`, `wbraid` → `google`; `msclkid` → `microsoft`; `fbclid` →
  `meta`; `ttclid` → `tiktok`). It replaces the stored record wholesale, keeping
  everything that arrived together plus the landing's path, so a later Google
  or press visit replaces last month's email UTMs. A landing with none of them
  (direct, or navigation within the site) never replaces an unexpired record.
  Records expire after 30 days.
- **Only the click ID's network is stored**, never the ID: it identifies one ad
  click, and the kit has no use for it beyond the channel.
- **Direct visitors get a record too.** With no unexpired record, a direct
  landing stores just its path (`landingPath`), so `landing_path` is known for
  every visitor. It holds no attribution: `readStoredUtm()` stays null and the
  channel is `direct`, and the next UTM, referrer or click-ID landing replaces it.
- **The referrer is reduced to its hostname** (lowercase, no path, query or port,
  and a single leading `www.` removed so `www.instagram.com` and
  `instagram.com` report as one; other subdomains stay) and is ignored when it
  is internal (checked on the full hostname): the page's own host, any host on the same
  site domain (the last two labels: `www.examplewinery.com` and
  `store.examplewinery.com` are both `examplewinery.com`), or a configured internal
  host. The two-label rule ignores the public suffix list, so on a `.co.uk`-style
  domain every `*.co.uk` site counts as internal; list hosts explicitly there.
- **Brand hosts on other domains** (a store on the platform's domain, an auth
  host) must be listed, or a visitor coming back from them reads as a referral
  and loses their UTMs:

  ```ts
  configureUtmStorage({
    storageKey: 'example_utm_v1', // optional; default pg_utm_v1
    internalHosts: [EXTERNAL_STORE_ORIGIN], // origins or hostnames
  });
  ```

  Each option you pass replaces its current value and the ones you leave out
  keep theirs, so a later `configureUtmStorage({ storageKey })` (e.g. from
  `CartRuntime`) doesn't clear `internalHosts`. An entry that is neither a
  hostname nor an origin throws. Existing `configureUtmStorage({ storageKey })`
  calls need no change and capture referrers automatically.
- `document.referrer` is read on the **first capture of a document** only: under
  the Client Router it keeps the landing's value through client-side
  navigation, so re-reading it would start a new touch on every page.
- Stored shape (same key, same TTL):
  `{ params, referrerDomain?, clickId?, landingPath?, capturedAt }`, with the
  optional keys present only when known, e.g.
  `{"params":{},"referrerDomain":"google.com","clickId":"google","landingPath":"/wines","capturedAt":"…"}`
  for a Google Ads click, or `{"params":{},"landingPath":"/","capturedAt":"…"}`
  for a direct visitor. Records written by older kits read unchanged, and a
  0.5.0 record's `www.` referrer is normalized when read. Older kits read a
  record without UTMs or a referrer as no attribution.
- Readers: `readStoredUtm()` returns the stored UTM params or null (also null for
  a touch without UTMs), as before. `readStoredAcquisition()` returns
  `{ utm, referrerDomain, clickId?, landingPath? }` (`utm` and `referrerDomain`
  null when unknown), and `classifyChannel(acquisition)` its channel.
- **Checkout records the touch on the order** (since 0.15.0). The cart's
  checkout sends `POST /checkout/session` the store's `attribution`, built by
  `checkoutAttributionOf(acquisition)`: `utmSource` … `utmContent`,
  `referrerDomain` (the hostname, as stored) and `landingPage` (the landing's
  path, as stored), each only when known, and no `attribution` with no touch.
  It never sends `gclid`, `fbclid`, `msclkid`, `ttclid`, `referrerUrl` or
  `shortCodeId`: the kit stores none of them (an ad click's network, never its
  ID). So a paid click with no UTMs is recorded by its referrer, as Organic
  Search from `google.com` or Organic Social from `facebook.com`, not as paid
  (or as Direct with no referrer); tag ads with `utm_medium` (`cpc`,
  `paid_social`) to record them as paid. It leaves `firstTouchFallback` to the
  store, since it stores the last touch, not the first. The checkout URL still
  carries the UTMs. A custom adapter's `createCheckout` gets
  `{ utm?, acquisition? }`: one that posts to `/checkout/session` sends
  `{ attribution: checkoutAttributionOf(input.acquisition) }`, never its input
  as is (the store refuses an unknown key). Before 0.15.0 the kit sent the
  store a `utm` key, which the store ignores.

Limitations: in-app browsers (Instagram, Facebook, TikTok) and email apps often
send no referrer, so without UTMs or a click ID those visits read as `direct`;
tag links you control. (Meta's `fbclid` on outbound links means many
Facebook/Instagram visits now read as `social` even without a referrer.) Google and most sites send only their origin (the default
`strict-origin-when-cross-origin` policy), which is all the hostname needs, but
never the search terms.

### Upgrading a site to 0.6.0

Nothing is required: a site that changes nothing keeps working, and its events
gain `click_id_type`, `landing_path` and the new channel rules on the next
deploy. To measure store hand-offs:

1. Call `trackStoreLinkClicks({ origins: <store origin(s)> })` once, next to
   `initAnalytics` (see [Store link clicks](#store-link-clicks-trackstorelinkclicks)).
2. Add `data-store-destination` to the store links: club join CTAs
   `club_join`, shop/product links `shop`, sign-in/account `account`,
   tasting/visit booking `reservation`, gift cards `gift_card`. Unannotated
   store links still report, as `other`.

What changes in the data (check charts and filters):

- `referrer_domain` drops a leading `www.`: filters on `www.google.com` or
  `www.instagram.com` need the bare domain (`google.com`, `instagram.com`).
  Stored 0.5.0 records are normalized when read, so the change is immediate.
- Ad clicks move channel: a `gclid`/`msclkid`/`ttclid` landing without a known
  `utm_medium` is now `paid` (it was `search`, `referral` or `campaign`), and
  an `fbclid` landing is `social`.
- Direct visitors now have a stored record (`landingPath` only), so
  `landing_path` appears on direct visitors' events; `channel` stays `direct`
  and nothing new is forwarded to the store.
- `checkout_started` is now sent at once (with `store_link_clicked`) instead of
  in the next batch, so fewer are lost to the checkout navigation.

## Gift cards and configured bundles

Since 0.9.0 the cart takes three kinds of add, tagged by `kind`
(`CartAddInput`): a product (`kind` may be left out, so every 0.8 add is
unchanged), a gift card, and a configured (pick-your-own) bundle. A fixed bundle
(a box of wines sold as one product) is a product add. The product detail read
says which a product takes: `fetchStorefrontProductBySlug` returns `purchase`,
one of `product`, `fixed-bundle`, `configured-bundle`, `gift-card` or
`not-sold-here`. Send a gift-card or configured add only for a product whose
`purchase.kind` says so. A product `not-sold-here` is never added; its `cause`
says why: `reservation`, `ticket`, `on_premise_only`, `requires_modifiers`
(every variation needs a modifier the cart add cannot send), or `unrecognized`
(since 0.15.0: a cause or a way of selling the kit does not know, or a
descriptor it cannot read, with what the store sent in `platform`). The kit
fails closed: a descriptor it cannot read is not sold here, never an ordinary
add, except a fixed bundle, which the store adds as one.

### Planning the add (`planCartAdd`, since 0.10.0)

`planCartAdd({ seed, product, order? })` from `/pdp` turns the page's CMS seed
(`CartProductSeed`), the product read (or null when it failed) and, for a gift
card or a configured bundle, the shopper's order into the cart's add. It returns
`{ ok: true, input }` or `{ ok: false, problem }`, and is pure: the island reads
the product and adds.

| `purchase.kind` | `order` | `input` |
|-----------------|---------|---------|
| absent or `product` | none | the default variation's add, exactly as `buildStorefrontCartProduct` (unchanged since 0.9) |
| `fixed-bundle` | none | the same, with the bundle's wines in `display.components`, so its line is captioned at once |
| `configured-bundle` | `{ kind: 'configured-bundle', picks, expectedUnitPriceCents? }` | a `ConfiguredBundleAddInput` from `resolveBundleChoices`, at the price the page showed (else the kit's price for the picks), captioned with the chosen wines |
| `gift-card` | `{ kind: 'gift-card', amountCents, recipientEmail, message? }` | a `GiftCardAddInput` for one card |
| `not-sold-here` | any | none: `problem` `not-sold-here` with its `cause` (and `platform` when it is `unrecognized`) |

```tsx
import { planCartAdd } from '@bonafide/store-kit/pdp';
import { useAddToCart } from '@bonafide/store-kit/react';
import { fetchStorefrontProductBySlug } from '@bonafide/store-kit/storefront-api';

const { addToCart, error } = useAddToCart();
// `seed` is CMS content: the join key, the line's title and an image fallback.
// The DETAIL read (by slug): only it carries `purchase`.
// (No slug: no read, `product` is null and the plan says `product-unread`.)
const product = await fetchStorefrontProductBySlug(seed.slug, storefrontApi);

const card = planCartAdd({
  seed,
  product,
  order: { kind: 'gift-card', amountCents: 10000, recipientEmail, message },
});
if (card.ok) await addToCart(card.input);
else showProblem(card.problem); // the site's own words for each `problem.kind`

const pair = planCartAdd({
  seed,
  product,
  order: {
    kind: 'configured-bundle',
    picks: [
      { productSlug: '2023-among-the-ranks', units: 1 },
      { productSlug: '2023-hermosillo', units: 1 },
    ],
    expectedUnitPriceCents: 13500, // the CMS price the page shows
  },
});
// `error` (a CartErrorPayload) carries the platform's `refusal` and `message`.
```

- **Nothing is substituted.** An amount the card does not sell, a wine the
  bundle does not offer, a group's units outside its range: each is refused with
  a typed `problem`, never swapped. Prices are the exception: when the CMS price
  sent as `expectedUnitPriceCents` differs from the store's, the platform adds the
  bundle at its own price. The line has the CMS price until the cart answers the
  add, then the store's.
- **`problem.kind`** is one of: `product-unread` (with the seed's `slug`),
  `not-sold-here` (`cause`), `needs-order` (a gift card or configured bundle
  planned without an order), `order-mismatch` (the order is for another kind
  than the read says; `purchase` absent when the read carried no descriptor),
  `no-sellable-variation`, `gift-card-order-refused` (`issues`, every one in
  field order: an `amountCents` not offered, a `recipientEmail` `missing` or
  `invalid`, a `message` `too-long`) and `bundle-choices-refused` (the
  `BundleChoicesRefusal`). None carries shopper copy.
- **A gift-card order** is trimmed: the recipient email is required (the card
  is emailed to it) and must pass zod's `z.email()`, the platform's own check; a
  blank message is no message; a message over `purchase.messageMaxLength` is
  refused. A form checks the same rule before any store read with
  `checkGiftCardOrderFields({ recipientEmail, message }, { messageMaxLength? })`
  from `/pdp`: the same `GiftCardOrderIssue`s for those two fields, `[]` when
  they pass (no length check without `messageMaxLength`).
- **A configured bundle** is added as its default variation; a read without one
  is `no-sellable-variation`, never another variation.
- **Bundle captions** name each wine as the platform names the line when it can:
  `<product> — <variation title>` ("2022 Syrah — Magnum"), else the product
  name, with a configured candidate's bottles as units × its bottles per unit.
  The product read carries no unit, so a wine the platform names by its unit
  (`<product> <unitName>`) is captioned by its title until the add is answered:
  the platform's caption then replaces the kit's (since 0.10.0; one the
  platform's line lacks keeps the kit's).
- **The line's title.** A product or fixed bundle keeps the seed's (CMS) title,
  as before. A gift card or configured bundle is titled with the store's product
  name (the seed's only when the product has none), because the platform names
  those lines by it on every cart read; once the add is answered the line takes
  the platform's title. The image is the store's, else the seed's.

**A product card** asks `planCardPurchase(seed, product)` what its button does:
`add` (a product, a fixed bundle: `input` is the add), `open-product-page` (a gift
card or a configured bundle needs the shopper's input: link to its page),
`not-sold-here` (`cause`) or `unavailable` (`problem`). Give it the product
DETAIL read (`fetchStorefrontProductBySlug`): the catalog list read carries no
`purchase`, and a product without one plans as a plain product, so a gift card
from the list read would plan `add`. Every arm for a read product carries
`viewedProduct`; pass it to `usePurchaseAction` so a card with no add still
reports `product_viewed`:

```tsx
const plan = planCardPurchase(seed, product);
const action = usePurchaseAction({
  input: plan.kind === 'add' ? plan.input : null,
  viewedProduct: plan.viewedProduct,
});
```

**Customers' own prices** show on a site that says so, with `showCustomerPrices: true` in
the one `storefrontApi` value all islands share. The first panel, card or
`useCustomerSession()` that starts the page's session read settles it for the whole page,
on or off: an island that says otherwise follows, and the console warns. Without it no
price waits for the session read or is asked for, whatever the winery has switched on: the wine page and
the cards show the public price at once. With it, the winery's switch in the session
answer (`customPricesEnabled`) decides.

**A card's price** comes from `useCustomerPrice`, so that a customer with a price of
their own sees it in the list too:

```tsx
const variationIds = product?.variations.map((variation) => variation.id);
const price = useCustomerPrice({ storefrontApi, variationIds });
const action = usePurchaseAction({
  input: plan.kind === 'add' ? plan.input : null,
  viewedProduct: plan.viewedProduct,
  customerPrice: price, // the drawer opens with the price the card shows
});

<CustomerPrice price={price} classes={classes}>
  {/* the site's own price, for visitors and for wineries without custom prices */}
  $48
</CustomerPrice>
```

`price.shown` is `undefined` where the site's own price stands (always without the setting). Otherwise its `kind` is
`loading`, `failed`, `retail` or `own`, and `price` ("$40") and `retailNote` ("Retail
price $48") are the texts, each with "from" where the sizes differ in it. No card shows an
amount before the page's one session read has answered. For a visitor, or a winery
without custom prices, nothing more is asked. For a customer the sizes named within 50 ms
go out together, in requests of up to 500 sizes; cards that arrive later (Load more) make
a request of their own. A page that was left or hidden asks again when it comes back. The
whole wait is six seconds at most.

Name every size the card stands for: with one of them unknown, the lowest price is too, and
the card says "The price didn't load." Leave `variationIds` undefined while the product
isn't read. When the product read itself failed, Try again has to read the product too:
wrap `price.retry` for that. A price in the page's built HTML shows before any script
runs: leave it out.

`price.retry()` asks again for every price on the page that didn't load. For one message
above the list instead of one on each card, give each `CustomerPrice` `hideFailed`, so
that a card without a price says nothing, and put this above the list:

```tsx
const { somePricesFailed, retry } = useFailedPrices(storefrontApi);
const tryAgain = () => {
  readFailedProductsAgain(); // your own product reads: the kit doesn't repeat them
  retry();
};

<div role="status">
  {somePricesFailed && (
    <p>
      Prices didn't load. <button onClick={tryAgain}>Try again</button> to see what each
      item costs.
    </p>
  )}
</div>
```

Keep `CustomerPrice` outside the card's link: it can hold a button.

**`buildStorefrontCartProduct` and `resolveCartProduct`** return the same add as
before for a product, the captioned add for a fixed bundle, and no `cartProduct`
(null) for a gift card, a configured bundle or a product not sold here, so an
existing card shows UNAVAILABLE instead of an add the platform refuses, and a
panel shows `degraded`. `ResolvedCartProduct.purchase` and
`usePurchasePanel().purchase` say which, so a page can show its own form.

**`usePurchaseAction` takes any `CartAddInput`.** For a product add nothing
changes. A configured bundle's `quantityInCart` counts the line with its choice
(`sameCartLineForAdd`); a gift card's is always 0 (each card is its own line).
The `resolve-commerce` policy checks a product add's variation only, so pass a
`resolved` policy for a gift card or a configured bundle.

**A picker** (one choice group at a time) asks `canAddBundleUnit(rules, picks,
slug)`, `maxBundleUnitsFor(rules, picks, slug)` and `isBundlePickComplete(rules,
picks)` from `/cart`. `rules` is the group's `{ minUnits, maxUnits, candidateCap }`,
from the product read or the CMS; `picks` are `BundlePick`s.

**A page that adds through `cartStore` itself** (no React) reports the add with
`productAddedToCartEvent(input)` from `/analytics`, the event `useAddToCart`
sends. It is null for a gift card or a bundle without `productSlug`:

```ts
const event = productAddedToCartEvent(input);
if (event) track(event);
```

### By hand

```tsx
import { checkGiftCardAmount, resolveBundleChoices } from '@bonafide/store-kit/cart';
import { useAddToCart } from '@bonafide/store-kit/react';
import { fetchStorefrontProductBySlug } from '@bonafide/store-kit/storefront-api';

const { addToCart, error, status } = useAddToCart();

// A configured bundle. `picks` come from the CMS: each wine's storefront slug
// (the join key) and how many units. Matched by slug, never substituted.
const pack = await fetchStorefrontProductBySlug('2026-holiday-pack', storefrontApi);
if (pack?.purchase?.kind === 'configured-bundle') {
  const result = resolveBundleChoices(pack.purchase, [
    { productSlug: '2023-among-the-ranks', units: 1 },
    { productSlug: '2023-hermosillo', units: 1 },
  ]);
  if (!result.ok) showPickProblem(result.refusal); // the site's own message
  else
    await addToCart({
      kind: 'configured-bundle',
      productVariationId: pack.variations[0].id,
      productSlug: pack.slug,
      choices: result.choices,
      expectedUnitPriceCents: result.expectedUnitPriceCents,
      display: { title: pack.name, unitPrice: result.expectedUnitPriceCents },
    });
}

// A gift card. The amount is CMS content, checked against what the product sells.
const card = await fetchStorefrontProductBySlug('gift-card', storefrontApi);
if (card?.purchase?.kind === 'gift-card') {
  const amount = checkGiftCardAmount(card.purchase, 10000);
  if (amount.ok)
    await addToCart({
      kind: 'gift-card',
      productId: card.id, // the platform id, not the slug
      productSlug: card.slug,
      amountCents: amount.amountCents,
      recipientEmail,
      message, // optional, 1 to purchase.messageMaxLength characters
    });
}
// `error` (a CartErrorPayload) carries `refusal` and the platform's `message`.
```

- **Refusals are typed and the message is the platform's.** A refused add
  rejects with a `CartRequestError` whose `refusal` is a `CartRefusal` tagged by
  the platform's `data.reason` (`configuration_refused` carries the group and
  candidate, `price_changed` a price, though the platform no longer refuses for one,
  `invalid_input` the field issues, and so on; `unrecognized` for a reason the kit
  does not know yet). Show `message` as given: it is written for the shopper.
  Event tickets are the exception: `CartSidebar`'s `ticketCopy` words their
  refusals. See `/events` in the
  [store-kit README](packages/store-kit/README.md#events).
- **A gift-card or configured add settles when the platform answers.** The line
  appears at once; the promise (and `useAddToCart`'s `status`) waits for the
  write, and a refused add is taken back off the cart before it rejects. A
  product add still resolves at once, as before.
- **Gift cards.** Each add is one new card on its own line. The adapter mints the
  platform's `idempotencyKey` once per add and sends it unchanged on every retry
  of that add, so a retried add answers the same card. A gift-card line has
  `giftCard: { amountCents, recipientEmail?, message? }` and `quantityFixed: true`;
  the sidebar draws it remove-only, with `For <recipient>` under its name
  (`recipientCaption` rewords it). `cartStore.updateItem` refuses any quantity but 0
  (`quantity_fixed`) and turns 0 into a removal, because the platform refuses even
  a `PATCH 0` on a card.
- **Configured bundles** are one line captioned with the chosen wines, like a
  fixed bundle, with `configuration: { choices, modifierIds }`. The same choice
  added again joins its line, as on the platform; a different choice is its own
  line.
- **Items saved in the store's own cart.** For a signed-in customer `CartSidebar` says
  "You have 2 items saved in a separate cart." with the link "View saved cart" to `/cart`
  on the store's host. It asks `GET /carts/saved` each time the drawer opens, and keeps
  nothing after it closes. It needs a page that reads the session: one with a purchase
  panel or `useCustomerSession()`. A visitor, a count of 0, a failed read and a store that
  doesn't have the read yet show no line. `savedCartMessage` (a function of the count) and
  `savedCartLabel` reword it.

- **Prices in the drawer** come from the store's cart, before promotions, a
  customer's own price included. The drawer reads the cart and its quote again each
  time it opens. A line whose price isn't known says "The price didn't load." with
  Try again, and a cart that can't be read "Your cart didn't load.":
  `priceFailedMessage`, `cartFailedMessage` and `retryLabel` reword them. A drawer of
  your own reads `line.priceStatus` before it shows `line.unitPrice`, and calls
  `cartStore.retryRead()`. Where a customer may have prices of their own, a page that is
  left or hidden drops the cart's amounts (`priceStatus` is `loading`) and reads the cart
  again once it is back and the same customer is known.

## Standard cross-site conventions

- Cart events: `pg:cart-refresh`, `pg:cart-open` (window CustomEvents any
  script can dispatch; the kit cart store listens).
- Mock cart cookie: `pg_mock_cart_id`.
- UTM storage key: `pg_utm_v1` (pre-kit sites keep their original key via
  `configureUtmStorage` / the `utmStorageKey` prop on `CartRuntime`).
- Customer commerce context: `POST /purchase-context` batches pricing,
  availability, and memberships for visible PDP variations. A membership's
  `status` is `active`, `skipping_release`, `on_hold`, an older build's `paused`
  or `hold_manual`, or `unrecognized` (with `platformStatus`); one the kit does
  not know never fails the read, and one it cannot read at all is left out.
  Every status but `unrecognized` makes the visitor a member here
  (`isRecognizedMembership`: the signed-in badge, the allocation lens's
  members-only gate, no club upsell); what a member may buy, and at what
  price, is the store's answer (availability, pricing) whatever the status.
- Who may buy (retail lens): a panel follows the page's shared session read, so for a
  visitor the platform denies with no request path it shows `members-only` (signed out:
  sentence, SIGN IN to the store, waiting list when `waitingListHref` is set) or
  `not-allocated` (signed in). A 0.7.x panel given `customerContextApi` without `session`
  keeps a denial `unavailable`. See `docs/winery-store-requirements.md` §4 and §7.

## Customer sign-in (the store's)

The store, on the winery's own domain (`store.example.com` beside
`www.example.com`), holds the one sign-in in its HttpOnly cookies. A site holds
no session, no customer token and no secret key, and has no auth route: the kit
calls the public storefront API on the store's host with
`credentials: 'include'`, and the browser attaches the sign-in.

```tsx
// The page's islands. The panels share one session read; the cart never waits for it.
<CartRuntime client:load storefrontApi={storefrontApi} />
<ExamplePurchasePanel client:load storefrontApi={storefrontApi} slug={slug} cartSeed={seed} />
```

```tsx
// A header account link: the same read, no request of its own.
import { useState } from 'react';
import { customerSessionStore } from '@bonafide/store-kit/storefront-api';
import { useCustomerSession } from '@bonafide/store-kit/react';

export function AccountLink({ storefrontApi }) {
  const { status, customer } = useCustomerSession(storefrontApi);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  if (status === 'authenticated') {
    const signOut = () => {
      setSignOutFailed(false);
      setIsSigningOut(true); // it can take a few seconds: the cart is saved first
      // On success the page reloads. A rejection (a CustomerSignOutError) changed
      // nothing on the page: say that the sign-out failed, and keep the button.
      // Pressing it again is safe, whatever became of the first try.
      customerSessionStore.signOut().catch(() => {
        setSignOutFailed(true);
        setIsSigningOut(false);
      });
    };
    return (
      <>
        <button type="button" onClick={signOut} disabled={isSigningOut}>
          Sign out{customer?.firstName ? `, ${customer.firstName}` : ''}
        </button>
        {signOutFailed && <p role="alert">We couldn’t sign you out. Try again.</p>}
      </>
    );
  }
  // pending and unknown render as signed out, the same as the server-rendered header
  return (
    <button type="button" onClick={() => customerSessionStore.signIn()}>
      Sign in
    </button>
  );
}
```

- **One read per page load.** Every purchase panel and every `useCustomerSession()`
  share one `GET /auth/session`: `pending` until it ends, then `authenticated`,
  `anonymous`, or `unknown` when the read failed, took over 6 s or was answered with an
  error (logged). Render `unknown` as signed out; it causes nothing else. Two cases read
  again: another tab signs out while the read runs, and the Back button brings back a page
  that shows a customer.
- **Sign in** (`signIn(returnTo?)` / `createSignInUrl(returnTo?)`) visits the store's
  sign-in and comes back to the current page, without its UTM and ad click-id
  parameters or any username and password. A `returnTo` that is not on the page's own
  origin throws.
- **Sign out** (`signOut({ redirectTo? })`) sends one `POST /auth/logout`, redirects not
  followed, never renewed; a second press while it runs joins it. It carries the token of
  the cart the page uses, which `CartRuntime`'s adapter keeps. A page without a cart
  runtime, or with a cart adapter the kit did not make, takes it from the
  `tokenStorageKey` of the `storefrontApi` the session was configured with, or the default
  key. The store moves that cart into the customer's account. On the endpoint's own 2xx
  the cart token stored there is removed, whichever it is, the session becomes
  `anonymous`, and the page reloads, or goes to `redirectTo` (an http(s) URL on this
  site, username and password dropped; one that is this document, a fragment at most
  differing, is gone to and then reloaded). A session subscriber that throws, on this or
  any publication, is rethrown asynchronously and stops nothing. A `redirectTo` off this
  site is refused before anything is sent.
- **Cart changes and Sign out.** Changes under way when Sign out is pressed finish first,
  for three seconds at most; then the token is read and the request sent. So a bottle
  still being added goes into the account, the first one included, and the promise can
  take that much longer: show that the button is busy until it settles. Until the answer
  the cart takes no new change (a call rejects with `cart_unavailable`) and the kit's
  cart controls are off; with your own, turn them off while `useCartStore()` says
  `isSigningOut`. If the sign-out fails, they are on again and the cart is as it was.
- **What a sign-out can lose.** It goes ahead after the three seconds, so an add the store
  has not answered by then can be missing from the account. It doesn't wait for another
  tab: a bottle being added there at that moment can be lost, and so can a cart that a
  visitor starts there between the store's sign-out and this tab hearing of it. A
  confirmed sign-out leaves no cart for the next person: a token that arrives later is
  not kept, in this tab or another.
- **When the token stays.** If nobody was signed in on the store (`not_signed_in`), the
  cart is the visitor's and stays. After a try that got no confirmation, the same answer
  means that the earlier try went through, so the token goes. The kit notes each try in
  local storage (`pg_sign_out_unconfirmed_v1`) to tell the two apart. A store that does
  not answer what became of the cart yet has not moved it; the token goes, as before.
- **Other open tabs.** A tab that shows a signed-in customer hears of a confirmed sign-out
  (a `storage` event on `pg_signed_out_at_v1`), forgets them and reloads. This needs a page
  that reads the session: one with a purchase panel or `useCustomerSession()`. A page
  restored from the back-forward cache that shows a customer reads the session again and
  reloads when that customer is no longer signed in. A tab left open while the customer
  signs out on the store's own pages isn't told: it shows the customer until it reloads.
- **A page that has signed out sends nothing further and holds nothing of the customer
  until it reloads.** The cart is empty, and the customer's prices, availability and
  memberships are gone from the panels and `customerCommerceStore`. From the 2xx until the
  document unloads, no kit request carrying the store's cookies or the cart token is sent (session, purchase context, product cards, cart), no
  answer to one still in flight changes anything, and the kit leaves cart token storage
  alone: nothing is written back (`createLocalStorageCartTokenStorage()` drops its writes
  too), and a late `404` or rejected-token `401` clears nothing another tab has saved. A
  cart write or checkout the visitor starts reloads the page for them, once, and rejects
  with `CartRequestError` code `signed_out`; a refresh, a quote or any other background
  call does nothing and doesn't reload, and a `CartRuntime` remount changes
  nothing. Every session store on the page (`useCustomerSession()`, and any made with
  `createCustomerSessionStore()`) reads `anonymous`. The one answer still applied is a
  panel's public product read, which carries no cart token and, with the page and the store on different origins as documented,
  none of the store's cookies (it uses fetch's default `same-origin` credentials). That
  is what a document the navigation does not replace (the target answers `204`, or the
  visitor stops it) looks like: it works again after a reload, and reloads if it is
  restored from the back-forward cache. `signOut()` again on it sends nothing and reloads
  or navigates again. The rule covers the kit's background requests, applied answers and
  token writes; a navigation the visitor starts is not one, so `signIn()` (and
  `startLogin()`) still goes to the store's sign-in, which is how the account link
  recovers, and a cart action's reload is the other.
- **A `tokenStorage` the site supplies must not throw.** If it does during a
  sign-out, the sign-out still completes and the error is logged, but that storage may
  keep the token.
- **A rejected sign-out** (`CustomerSignOutError`) changed nothing on the page: show the
  shopper the failure, as above. With an HTTP `status` below 500 the store refused and the
  shopper is still signed in. With `503 sign_out_unavailable`, any other status from 500
  up, or none (an unreachable store, a redirect: `code` `redirected`, half an answer:
  `incomplete_answer`, no full answer within 6 s: `timeout`), part or all of the sign-out
  may have happened, and signing out again is safe.
- **Pass every island the same `storefrontApi`**, `tokenStorageKey` included. The session
  store is configured by the first island that reads it, and a sign-out uses that key
  when the page has no cart runtime or a cart adapter the kit did not make.
- **A visitor not known to be signed in** (`anonymous`, or `unknown`) gets the panel's
  purchase-context read without cookies, so it can never show a customer's prices,
  memberships or signed-in badge.
- **Cart requests** carry cookies and follow no redirect (one fails like a network
  failure); against today's platform a `401 token_expired` answer is renewed once
  (`POST /auth/refresh`) and the request retried once.
- **Sign-in works only where the page and the store share a registrable domain.** A
  preview host on another domain, a `*.workers.dev` fallback or `localhost` shows every
  visitor signed out.
- **Until the platform owns it**, a sign-in that ends anywhere other than this page's
  or another tab's sign-out (a sign-out on the store, an expiry) leaves the cart the
  browser already holds.
- **0.7.x sites** (own `/api/auth/*` and `/api/store/*`, `PRIVATE_PG_SECRET`) keep
  working: `customerContextApi` on `CartRuntime` keeps cart requests at
  `credentials: 'omit'`, and `session` / `customerContextApi` on a panel keep 0.7.2's
  behaviour: a panel given `session` reads no store session, and one given
  `customerContextApi` without `session` reads none on the retail lens but still reads
  its own platform session from the store on the allocation lens, as 0.7.1 did.
  **`customerContextApi` on `CartRuntime` is
  the only switch for the cart**: the runtime cannot see a panel's props, so a 0.7.x site
  that passes only `session` to its panels sends cart requests with cookies, and the page
  logs one `console.warn` naming the fix. The `customer-auth` exports are deprecated.
- **Upgrading to 0.8.0:** a retail `PurchasePanel.States` must pass `membersOnly` and
  `notAllocated` (a panel following the shared read reaches both); without them it no
  longer compiles, and there is no fallback to `unavailable`.
