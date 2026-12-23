# Customer Site Rules

Status: canonical
Owner: Pretty Good engineering
Applies to: every winery site
Last verified: 2026-12-23
Update trigger: an invariant is added, changed or retired, or a site is added.

Non-negotiable rules every Pretty Good winery site must follow. These are
invariants, not suggestions — a site that breaks one has a bug. Each site's `AGENTS.md`/`CLAUDE.md` should link here;
where a site doc and this file disagree, **this file wins**.

For *how* to build a site, see `PLAYBOOK.md`; for *what the kit is*, see
`README.md`. This file is only the rules.

---

## 1. One source of truth for server-side data

A site's server-side rendering (SSR) reads each kind of data from a **single
source of truth for that domain**. There are two domains and two sources, and
they never overlap:

- **Catalog and collections: the Bonafide Storefront API (`/api/public/v1`).**
  It owns product metadata and product collections: names, vintages, varietals,
  AVA, ABV, case production, descriptions, bottle images, the ordered site
  collections, prices, stock, allocations, clubs and events.
- **Editorial: the CMS (Sanity).** It owns editorial pages and optional
  per-product editorial overlays: brand storytelling, winemaker quotes,
  art-directed overrides and custom SEO overrides.

Blurred data provenance ("where did this value come from?") is itself the bug
this prevents. Every site has a CMS, because marketing must be able to change
editorial content without a deploy; whether the catalog is Bonafide-driven is
the site's decision (see "One owner per field").

Concretely:

- **Live catalog reads happen at build time only.** For a live (production)
  build, a site that has adopted Bonafide catalog metadata reads the Bonafide
  catalog and collection endpoints while it builds, to prerender static pages
  (sites that have not adopted read only Sanity at build time). Those pages stay
  fresh by rebuilding: Hookdeck Outpost delivers a `digest` of
  `product.changed`, `product-collection.changed` and `club.changed` events and
  triggers the rebuild. No topic covers events, so a site with event pages also
  rebuilds on a schedule. Editorial content rebuilds the same way from the Sanity
  publish webhook (`PLAYBOOK.md` §5).
- **No Store API calls during live page requests; preview builds read on
  demand.** Production pages are prerendered static HTML, so visitor page
  requests never call the Store API server-side (only build-time prerendering
  reads it on adopting sites). That keeps TTFB low and removes the runtime blast
  radius when the Store API is slow or down: a slow or failed catalog read can
  fail a build (Rule 5), never a visitor's request. Reading the *public Store
  config* (publishable key / base URL) server-side to hand to a client island is
  fine — that is not a network call. Preview builds (staging, local dev) render
  pages on demand (Rule 7) and, on sites adopting Bonafide catalog metadata, are
  explicitly allowed to read the public catalog per request; a preview never
  serves visitors.
- **Live commerce state is client-side.** The build-time catalog is a snapshot.
  Current price, live stock and availability, member entitlements, the cart and
  checkout are read by `@bonafide/store-kit` islands after hydration, from the
  catalog slug the page was built with (for an event page, the event's ID), and
  degrade to the designed anonymous/unavailable state on runtime data failures.
- **One owner per field.** A field is owned by exactly one source. You may
  compose fields from both sources into a single view, but never source the same
  field from two places and never fall back across sources (no "API price, else
  CMS price"). If the owning source is empty, render bare (Rule 2) when the field is
  optional; a required one follows Rule 5.
- **Never duplicate catalog truth in the CMS.** Once a site adopts Bonafide-driven
  catalog metadata, the fields listed above leave the CMS rather than being
  copied from it. A Sanity wine record is no longer required for a product to
  exist on the site or in the Wine-Searcher feed: an optional Sanity overlay
  holds editorial fields only, and is joined to the catalog by the Bonafide
  product slug. A site that has not adopted keeps its catalog descriptors in
  the CMS under the same one-owner rule.

**The one exception: the Wine-Searcher datafeed.** A site may serve a
Wine-Searcher feed (`/winesearcher-feed.txt`) that reads the Store API
server-side at request time, because the feed's prices must be live and only
the platform owns them. The exception covers that one non-`/api` route and
nothing else. No live page, sitemap or other endpoint may use it as a precedent;
a new case needs a new, named exception here. Within the route:

- **One owner per field still holds (conditional on catalog adoption).**
  - *Sites adopting Bonafide catalog metadata:* the Storefront API owns which
    wines are listed and all catalog fields (name, vintage, bottle image,
    product slug for the product-page URL, SKU, price, unit size, stock and
    availability). No Sanity wine record is required, and catalog metadata is
    never duplicated in Sanity.
  - *Sites not yet on Bonafide catalog metadata:* the CMS owns what is listed
    and how it is described (name, vintage, product-page URL, image, join key),
    and the Store API owns SKU, price, unit size, stock and availability.
  Nothing falls back across sources.
- **On demand, never prerendered**, so a crawl never gets a stale price.
- **Public reads only**: the publishable key, sent with the site's own origin.
  No secret or customer-scoped call.
- **List purchasable wines only.** A variation goes in only when anonymous
  `/availability` reports it `purchasable`.
- **Fail fast, never partial.** If a Store API read fails or is incomplete (or,
  on a site with CMS-owned wine records, a CMS wine's join key has no matching
  product), the route answers `503`. An empty or partial feed would remove the
  winery's listings (Rule 5).

## 2. No CMS-masking fallbacks

When **optional** CMS content is missing, the site renders **bare**. Never hide
it behind hardcoded placeholder content — fabricated copy, synthetic list items,
default headings, stand-in marketing text. Missing content must be visibly
missing: an unfilled optional field is a content task, not something the template
invents.

What counts as optional is the site's decision, and the rest is **required**:
documents and fields the page cannot be correct without (for example, a site's
`siteSettings` and `navigation` documents). A missing
required document or field is not rendered bare; it follows Rule 5 (a problem block
in preview, a thrown error in production).

This is the editorial counterpart to commerce runtime failure handling: missing
required config and required content fail fast, while missing *optional* content
renders empty rather than fabricated copy.

## 3. Attribution is propagated, never re-authored

UTM parameters answer one question: **"what external thing brought this visitor
to the brand?"** A brand's marketing site and its store are **conceptually one
property on two origins** (e.g. `example.com` → `store.example.com`); they are
not external to each other. A visitor's journey has a *single* acquisition event,
and that attribution must be **carried forward** across every internal hop —
never **re-generated** at each link. Stamping a site's own domain as the
`source`/`medium` of an internal link is self-referral: it overwrites the real
acquisition (a new UTM'd landing starts a fresh campaign session in GA4) and
fills campaign reports with traffic the brand sent itself.

Concretely:

- **Internal links never author acquisition.** A link between pages/origins the
  brand owns (including the marketing → store hop) must not set `utm_source`,
  `utm_medium`, or `utm_campaign` to describe itself. Its job is **propagation**:
  forward the visitor's captured acquisition unchanged. The kit's
  `captureUtmFromLocation` + `forwardUtmToLinks` (store-kit `/utm`) does this
  — store-bound links carry the *stored* acquisition, which outranks any per-link
  value, so the store sees where the visitor really came from.
- **Per-link differentiation is limited to `utm_content`** (placement/variant:
  `homepage-hero`, `footer-cta`, `nav-shop`). This is the one dimension that is
  legitimately per-button, and only worth adding where a report will read it.
  Reserve `utm_campaign` for real, time-boxed initiatives (a release, a holiday
  push), authored centrally (ideally a CMS link), never hardcoded evergreen.
- **Site-level defaults are a single low-precedence gap-fill.** A `source`/
  `medium` default (e.g. `{source: '<brand>-site', medium: 'referral'}`) belongs
  in *one* place — the `forwardUtmToLinks` call — and only fills keys an
  otherwise-unattributed (direct) visitor leaves empty. It is never repeated
  per button.
- **Canonical URLs stay UTM-free.** `rel=canonical` (and internal share links)
  must strip UTM params, or tagged URLs leak into search indexes and create
  self-referrals.

If two origins of one brand share an analytics property, **cross-domain
measurement** (the GA4 linker) is the correct mechanism for session continuity —
not internal UTMs. The propagation above is the cross-tool / order-metadata
backstop and the source of placement (`utm_content`) data; it must stay
consistent with cross-domain measurement by never re-authoring `source`/`medium`/
`campaign`.

## 4. Delete what is not used

No speculative schema types, components, fields, modes, scripts or docs "for
later". If nothing queries, renders or references it, remove it; git keeps the
history. That includes code that has done its job: a **migration script is
deleted once it has been applied**, and a configuration mode no environment
builds goes the same way. A
Studio list that can never change the site is a bug. Run the site's dead-code
check (Knip) before opening a PR.

## 5. Fail fast, never mask

A broken configuration or a gap in required data stops the **build or deploy**;
it never reaches a visitor as a quietly different page.

- **Required config** (Sanity project and dataset, Store API URL and publishable
  key, store origin, Worker secrets) throws at dev, build or deploy and names the
  variable. No silent defaults, no default auth mode, no fallback to mock commerce
  outside stories and tests.
- **A production build throws** on a missing required field in a published
  document, and on a failed or incomplete build-time catalog read (Rule 1): it
  never prerenders a partial catalog. Throw from
  `getStaticPaths` where the route has one: a throw in a page body is swallowed by
  the prerenderer, which writes a zero-byte page and exits 0, so a build guard must
  fail on any empty prerendered page.
- **A preview build shows the problem**: an explicit, visible problem block in
  place of the page body, or of the one entry (nav item, link) that has the gap,
  never a stand-in value.

Rule 2 decides what a missing *optional* field looks like (bare). This rule
decides what happens when something the page *requires* is missing, including a
required document in a CMS that is not yet filled in.

## 6. Scripts never default to production

A script that writes (seed, migration, backfill, import) targets `development` or
requires an explicit `--dataset`; it never inherits `SANITY_DATASET` or `.env`,
which may point local dev at `production`. The `sanity` CLI's default dataset is
`development` too.

- A **seed** is a fixture loader for `development` only: it replaces documents
  and may prune editor-created ones, so it **refuses every other dataset with no
  override**, and the refusal is unit-tested.
- A **migration** reshapes existing documents after a schema change (not a
  handful of edits an editor can make in Studio in ten minutes). It is dry-run
  first, requires `--dataset`, refuses `production` without an explicit
  `--allow-production`, and is deleted once applied (Rule 4).
- Production content is edited in Studio.

## 7. Static and dynamic render the same

A page must render identically prerendered (a live build) and on demand (a preview
build, where Studio Presentation needs every editorial edit — and, where adopted,
public Storefront catalog updates — visible on the next request).

- **No request-scoped data in a prerenderable page or component.** Use only
  `Astro.url.pathname` and `.search`, never the origin, host, `Astro.request`,
  cookies, client address or `locals`: prerendered, `Astro.url` is the configured
  `site` URL; on demand it is the origin that was requested (a canonical built
  from it pointed staging at staging). Preview on-demand reads of Sanity or the
  public Storefront catalog (Rule 1) are allowed because they depend only on
  route params, site config, and request-independent runtime secrets (such as
  the Sanity read token used for draft previews, read via `getSecret` below),
  never on viewer-specific cookies, session state, or other request-scoped data.
  Request-scoped work belongs in `/api/*` routes (`prerender = false`) and
  client islands.
- **A page with `getStaticPaths` also resolves its own params on demand**, since
  Astro never calls it for an on-demand request — whether those params come from
  Sanity or from the Bonafide catalog in a preview build.
- **Secrets are read at runtime** (`getSecret` from `astro:env/server`), never
  through `import.meta.env`, which Vite inlines into the bundle that on-demand
  pages ship in.
- Enforce all three with a source-level test, and run the contract suite in both
  modes (see `PLAYBOOK.md` §6).
