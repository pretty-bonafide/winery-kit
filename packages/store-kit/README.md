# @bonafide/store-kit

The browser toolkit for a winery storefront on Bonafide. It talks to your
store's public Storefront API, keeps the page's one cart and one sign-in, works
out what a product page should offer each visitor, records attribution and
top-of-funnel analytics, and gives you React hooks over all of it. It renders
almost nothing itself: your site keeps its own markup.

For a ready-made product-page purchase panel built on this package, see
[`@bonafide/store-ui`](https://www.npmjs.com/package/@bonafide/store-ui).

## Install

```bash
npm install @bonafide/store-kit react
```

`react` (`^19.0.0`) is a peer dependency, needed for `/react` only.
`@amplitude/analytics-browser` (`^2.48.1`) is an optional peer, needed for
`/analytics` only. If you also use `@bonafide/store-ui`, install the same
version of both packages: they are released together.

Install it **once** per app. The cart (`cartStore`) and the sign-in
(`customerSessionStore`) are one store per page; two copies of this package on a
page mean two carts.

## Build-time catalog

Import `createCatalogReader`, `getWineDisplayName` and `formatWineVintage`
from `@bonafide/store-kit/catalog`. Use the reader at build time for live
pages and on demand for preview routes, with viewer-independent config.

```ts
import { createCatalogReader } from '@bonafide/store-kit/catalog'

const reader = createCatalogReader({ baseUrl, publishableKey, origin })
const products = await reader.listProducts()
const collections = await reader.listCollections()
const wine = await reader.getProduct('2022-syrah')
const home = await reader.getCollection('site-home')
const clubs = await reader.listClubs()
const club = await reader.getClub('estate')
const events = await reader.listEvents()
const event = await reader.getEvent('bubbles-and-brunch') // or its id
```

Use the full API root ending in `/api/public/v1` and an allowlisted site
origin. Dedicated server integrations can supply `{ baseUrl, secretKey }`
for the same anonymous reads. Never bundle a secret into a site.
Detail reads return null on 404. Other failures throw `BonafideCatalogError`
with URL, HTTP status (null for transport failures) and retryability.
Override `fetch`, `timeoutMs` (10,000 per attempt) or `retries` (two by
default, zero to five) as needed. Only network failures and 5xx retry.

For conditional reads pass `{ etag: null }` as the last argument on the
first call. Save the returned `data` and `etag` together per site and URL.
Pass `{ etag }` next time and reuse saved data when `notModified` is true.
Without options the methods return data directly.

`listClubs()` returns active clubs for the key's storefront in name then ID
order. Keep invitation-only clubs visible and show Join only when
`customerCanEnroll` is true. `getClub(slug)` returns null for unknown,
inactive, archived or other-site clubs. Rebuild on `club.changed` in the
Hookdeck Outpost digest.

Changes to an organization's default storefront or site domains do
not yet emit `club.changed` (WINE-7574). When the default storefront
changes, manually rebuild the club pages for both the old and new
default storefronts.

Both methods use `PublicClub` (wine-turbo#16812). The
catalog also exports `PublicClubType`, `PublicClubReleaseCadence` and
`PublicClubBenefitLine`. Unset nullable fields are present as null.
`estimatedReleasePrice` is a guide in integer cents. The actual price
is determined at release.

`listEvents()` returns the published events on the key's storefront, and an
empty list when there are none. An event stays in the list until its day is over
at the venue, though it may have ended that afternoon. `getEvent(idOrSlug)` also returns a published event that is over, and null for
a draft, an archived event or one on another storefront. Both use
`PublicEvent`. See [`/events`](#events) for what a page may keep of it.

Types `PublicProduct`, `PublicCollectionSummary` and `PublicCollectionDetail`
come from the Zod schemas in `src/catalog/schemas.ts`. When updating v1,
compare each GET 200 schema in `wine-turbo/docs/api/public-v1.openapi.json`
(baseline `9b5e8a784b`) against those schemas and update the test fixtures
together. Product lists and collection members carry `kind` and `issues`, detail carries
`purchase`. Collection detail derives its count from all returned members.
Plain tasting and fermentation notes remain optional compatibility fields.

Parsed products always include `wineName: string | null` and
`vintageKind: VintageKind | null`. The catalog exports `VintageKind` and
`vintageKindSchema` for `year` and `non_vintage`. Both fields are null for
packs, bundles, non-wine products and existing wines until A5 cleanup.
Missing fields in older responses default to null.

For wines, `getWineDisplayName` prefers the trimmed `wineName`, falling back
to `name` with an exact matching year prefix removed. Other product names
stay unchanged. `formatWineVintage` shows `Non-vintage` for `non_vintage`,
otherwise the numeric vintage or an empty string when absent.

## Configuration

Nothing reads environment variables. Pass your store's public API to whatever
needs it:

```ts
const storefrontApi = {
  baseUrl: 'https://store.example.com/api/public/v1',
  publishableKey: 'pg_pub_…', // safe in the browser
  // showCustomerPrices: true, // once the site shows customers their own prices
};
```

The key only works from origins your store allows. Sign-in works only when your
site and the store share a registrable domain (`www.example.com` and
`store.example.com`), because the store keeps it in its own cookies.

## Modules

Import from a subpath; there is no root entry.

| Import | What it gives you | Docs |
|--------|-------------------|------|
| `@bonafide/store-kit/storefront-api` | Clients for the public API: products (`fetchStorefrontProductBySlug`, `fetchStorefrontProducts`), the visitor's prices, availability and memberships (`createCustomerContextClient`, `POST /purchase-context`), sign-in (`customerSessionStore`: one session read per page, `signIn()`, `signOut()`). | [Customer sign-in](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md#customer-sign-in-the-stores) |
| `@bonafide/store-kit/cart` | The page's cart (`cartStore`): optimistic adds and quantity changes, checkout, the drawer's open state, and adapters for the Storefront API or a mock. Adds are products, event tickets, gift cards or pick-your-own bundles. | [Gift cards and configured bundles](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md#gift-cards-and-configured-bundles), [cart events](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md#standard-cross-site-conventions) |
| `@bonafide/store-kit/pdp` | Pure product-page logic: the purchase panel's state machine (`buildPurchasePanelView`, lenses `retail` and `allocation`) and `planCartAdd`, which turns a product and the shopper's choices into a cart add. | [Planning the add](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md#planning-the-add-plancartadd-since-0100), [`@bonafide/store-ui` states](https://www.npmjs.com/package/@bonafide/store-ui#states) |
| `@bonafide/store-kit/events` | Event pages: what a page is built with (`eventPageOf`), the browser's read of price, seats and sales window (`fetchTicketRead`), what the page shows for them (`eventView`), and tickets in the cart (`ticketAddInput`, `ticketCartCopy`). | below |
| `@bonafide/store-kit/react` | Hooks and components: `CartRuntime` (mount once per page), `usePurchasePanel`, `useCartStore`, `useCartSidebar`, `useCartIndicator`, `useAddToCart`, `useCustomerSession`, and the themeable `CartSidebar` drawer. | [Customer sign-in](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md#customer-sign-in-the-stores), [Storybook](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md#storybook) |
| `@bonafide/store-kit/utm` | Last-touch campaign attribution (UTM parameters, the ad network of a click id, the referrer's host, the landing path), kept in the browser for 30 days and carried onto links to the store and into checkout. | [UTM attribution and referrer](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md#utm-attribution-and-referrer-utm) |
| `@bonafide/store-kit/analytics` | Top-of-funnel events in your Amplitude project: page views, product views, adds to cart, checkout started, clicks through to the store (`initAnalytics`, `trackPageView`, `trackStoreLinkClicks`). No purchase events. | [Analytics](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md#analytics-amplitude) |
| `@bonafide/store-kit/analytics-proxy` | `forwardToAmplitude`: a server handler that relays analytics through your own domain, so blockers that drop third-party requests don't drop events. | [First-party endpoint](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md#first-party-endpoint-serverurl--analytics-proxy) |
| `@bonafide/store-kit/links` | URLs into the store: `buildClubJoinUrl` (club list or one club's join flow), `buildBookingUrl` (an experience's booking flow), `resolveStoreOrigin`. Pure, no requests. | below |
| `@bonafide/store-kit/money` | `formatUsdCents(cents)`: `5200` → `$52`, `4160` → `$41.60`. | below |
| `@bonafide/store-kit/privacy-policy` | A winery privacy policy generated from a profile (`businessName`, `contactEmail`, what the site collects), as sections or Portable Text. | below |
| `@bonafide/store-kit/customer-auth` | Deprecated: for sites on 0.7.x that keep their own session. New sites use `customerSessionStore`. | [`CHANGELOG.md`](https://github.com/pretty-bonafide/winery-kit/blob/main/CHANGELOG.md) |

### `/events`

An event page is built ahead of time from the event's text, and reads what
changes in the browser on each view, by the event's `id`.

The store's API must answer `GET /events` before event pages go live. A store
without that route answers 404, which these pages show as closed sales.

```ts
import { eventPageOf, eventView, fetchTicketRead } from '@bonafide/store-kit/events';

// At build time. The page keeps no price, seats or sales window.
const page = eventPageOf(event, {
  storeUrl: `https://store.example.com/products/${event.slug}`,
});

// In the browser, on each view, past the browser's HTTP cache.
const read = await fetchTicketRead(page.id, storefrontApi);
const view = eventView(page, read, { [ticketClassId]: 2 }, new Date());
```

`eventView` is pure. It returns when and where the event is, the ticket rows, the
notice, the button and the small print to draw, in words from `EVENT_COPY`. Pass `{ kind: 'loading' }`
until the read answers, and `null` for the time in the page built ahead of time
and in the browser's first render of it.

- **Date and place.** The winery may move an event after its page was built. Draw
  `view.when` and `view.where`: the live read's answer once it is ready, and
  until then, or if it fails, what the page was built with. "This event has
  passed." follows the same rule.
- **Seats.** The store says `available`, `low` or `sold_out`. The page says
  nothing, "Only N left" or "Sold out". N is never above 10, and an answer that
  names more is refused. The kit never works out seats itself: with 14 seats left
  the store says `available` for a table for four, and the cart refuses a fourth
  one.
- **Quantity.** While a ticket class is `available` there is no limit, and the
  cart refuses what does not fit. When it is `low`, the limit is the store's
  `maxPurchasableQuantity`.
- **Sales window.** The view follows the store's answer, not the shopper's clock.
  Read again to learn that sales have opened or closed.
- **Read failures.** A 404 for a page already built (the event was paused,
  archived or cancelled) reads as closed. Any other failure offers "Try again".
  An event that is over says "This event has passed." in both cases.
- **Time.** `whenLabel`, `instantLabel` and `isPast` use the venue's time zone,
  never the browser's. With no stated end, an event is past once its day is
  over at the venue.

`storeUrl` is where the members-only notice sends a member to sign in.

#### Selling the tickets

`EventTickets` from
[`@bonafide/store-ui/events`](https://www.npmjs.com/package/@bonafide/store-ui)
is the ready-made ticket panel. Publish it only once the store's cart accepts
tickets, a separate platform release from `GET /events`: until then the cart
refuses every one. To build your own, use the same pieces:

```tsx
import {
  settledQuantities,
  ticketAddInput,
  ticketCartCopy,
} from '@bonafide/store-kit/events';

// On every ready read (null for the first): what the shopper has chosen, held
// to what the store now allows.
chosen = settledQuantities(read, chosen);

// The button. Each chosen ticket type is one add, and one cart line.
for (const ticket of view.button?.chosen ?? []) {
  await cartStore.addItem(ticketAddInput(page, read, ticket));
}

// The cart drawer, on every page of the site that has one.
<CartSidebar theme={theme} ticketCopy={ticketCartCopy} />
```

- **Quantities.** `settledQuantities` starts an event's only ticket type at 1, and
  each of several at 0. When a later read lowers a limit or drops a type, keep what it
  returns, so that an old number cannot come back.
- **Read again** when the shopper returns to the tab and when the cart refuses a
  ticket. Keep the rows on screen while you do.
- **The cart line** is titled with the event and carries
  `event: { id, startsAt, timezone, ticketClassName }`. `ticketCopy` captions it
  `General · Sun, May 16, 2027 · 11:00 AM`. A custom `mapLine` must pass `event`
  on, or the line has no caption.
- **Refusals.** The store checks every add, quantity change and checkout. A
  refused ticket has the error code `ticket_refused` and a `refusal` with the
  `reason`, and `ticketCopy` words it on the ticket's own line:

  | `refusal.reason` | The line says |
  |---|---|
  | `ticket_sales_not_open` | Tickets aren't on sale yet |
  | `ticket_sales_closed`, `ticket_not_listed` | Online ticket sales have closed |
  | `ticket_sold_out` | Sold out |
  | `ticket_not_enough_seats` | Not enough seats left. Lower a quantity to continue. |

  A refused checkout names its lines in `refusal.itemIds`. A refused line is sent
  again only when the shopper changes that line. So with two ticket types of one
  event, lowering one does not clear the message on the other: the shopper changes
  that line too. Lowering or removing a ticket always works.
- **Price.** A ticket line shows the price from the page's last read. As with wine,
  the drawer's subtotal and total come from the checkout quote, at the store's price.

`planCartAdd` and `planCardPurchase` from `/pdp` still answer `not-sold-here` for a
ticket's product: tickets are sold on the event page, not on a product page.

### `/links`

```ts
import { buildClubJoinUrl, buildBookingUrl } from '@bonafide/store-kit/links';

buildClubJoinUrl({ storeOrigin: 'https://store.example.com' });
// https://store.example.com/clubs
buildClubJoinUrl({ storeOrigin: 'https://store.example.com', club: 'reserve' });
// https://store.example.com/clubs/reserve/join
buildBookingUrl({ storeOrigin: 'https://store.example.com', experience: 'estate-tasting' });
// https://store.example.com/visit?step=visit&experience=estate-tasting
```

The store looks the slug up among the experiences it lists online. When it
finds one, the booking flow opens on its "Plan your visit" step (date, time and
party) with that experience already chosen, and the URL changes to carry the
experience's id in place of the slug. When the slug is unknown, or names an
experience that can't be booked online, nothing is chosen and the flow opens on
its experience picker. Always pass the experience's slug: the winery sets it,
and it is the same in every environment. Never pass the platform's experience
id, which differs between environments.

Campaign attribution is added to these links by the `/utm` link forwarder at
run time, not here.

### `/money`

```ts
import { formatUsdCents } from '@bonafide/store-kit/money';
formatUsdCents(5200); // "$52"
```

Whole dollars drop the cents. Every price the kit formats goes through it.

### `/privacy-policy`

```ts
import { getWineryPrivacyPolicySections } from '@bonafide/store-kit/privacy-policy';

const sections = getWineryPrivacyPolicySections({
  businessName: 'Example Winery',
  contactEmail: 'privacy@example.com',
  usesCustomerAccounts: true,
});
```

`getWineryPrivacyPolicyPortableText` returns the same policy as Portable Text
blocks. Have it reviewed for your business before you publish it.

## More

- The [root README](https://github.com/pretty-bonafide/winery-kit/blob/main/README.md)
  has the long-form guides linked above.
- What changed in each release, and what to do when upgrading:
  [`CHANGELOG.md`](https://github.com/pretty-bonafide/winery-kit/blob/main/CHANGELOG.md).
- Source and issues: [github.com/pretty-bonafide/winery-kit](https://github.com/pretty-bonafide/winery-kit).

## License

See [`LICENSE`](https://github.com/pretty-bonafide/winery-kit/blob/main/LICENSE), also included in the package. It is not an open-source
license: read it before you use the package.
