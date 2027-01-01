# Changelog

`@bonafide/store-kit` and `@bonafide/store-ui` share one version
(`docs/releasing.md`). In 0.12.0 and 0.13.0 `store-kit` was
`@bonafide/storefront-kit`; in 0.11.0 the packages were
`@bonafide/storefront-kit` and `@bonafide/winery-ui`; up to 0.10.0 they were
`@pretty-good/storefront-kit` and `@pretty-good/winery-ui`. Each entry says what
changed and what a site must do to take it: **must** (it will not compile, or it
breaks), **notice** (it behaves differently with no code change) and **may**
(opt-in).

## [0.22.1] - 2027-01-01

Sign out waits for the cart (WINE-8683). This fixes the known limit of 0.22.0: a bottle
still being added at Sign out no longer stays in the browser. A site that uses the kit's
own cart controls needs no code change; one with its own drawer or buttons should make a
small one.

- **notice:** a bottle that is still being added when the customer presses Sign out
  goes into their account too, the first one included, if the store answers in time. `signOut()` lets cart changes
  under way finish first, for three seconds at most, so its promise can take that much
  longer: a button that shows it is busy until the promise settles needs no change.
- **notice:** from the press until the answer the cart takes no change: an add, a
  quantity change, a removal or a checkout, one already under way included, rejects with
  `cart_unavailable`. The kit's
  drawer, purchase panels, product card buttons and ticket panel are off for that time.
  If the sign-out fails, everything is on again and the cart is as it was.
- **notice:** a site with its own drawer or buttons should switch them off, Checkout
  included, while `isSigningOut` is true. It is in the cart state (`useCartStore()`,
  `useCartSidebar()`, `useAddToCart()`) and in `usePurchasePanel()`. Expect a refused
  change too: catch the rejection of `addItem`, `updateItem`, `removeItem` and
  `checkout`, since a press can come just before the controls are off. Around
  `CartSidebarView`, pass `linesDisabled` for the lines and `mutating` for Checkout.
- **notice:** a confirmed sign-out always leaves an empty cart in that browser. A cart
  token that arrives late, in this window or another, is no longer kept. The cart still
  stays when nobody was signed in on the store any more.

Checkout works again after the browser's Back button (WINE-8785).

- **notice:** a customer who goes to checkout and comes back with the Back button can press
  Checkout again. Before, in browsers that keep the page, the button said "Saving..." and
  stayed off until a reload. No code change is needed.

## [0.22.0] - 2026-12-30

A customer with a price of their own sees that price in the cart drawer, on the wine page
and on the site's list cards (WINE-8684).

**Changes on every site**, with or without the setting below. They are all in the cart
drawer:

- **notice, more reads:** an add, and opening the drawer, each read the cart once more
  than before. So does every `cartStore.refresh()` and `pg:cart-refresh`. Before, those
  read it only until the cart had loaded once.
- **notice, a change of quantity or a removal that fails:** the line says why, or "This
  change wasn't saved. Try again.", and the cart is read again. Once that read succeeds
  the line has the store's quantity and checkout is open; until then checkout is held
  back. Before, the line kept the shopper's quantity, showed the technical message and
  held checkout back.
- **notice, the store's price:** a line takes the store's price after an add or a change.
  Before, a line added on the page kept the page's price until a reload.
- **notice, what isn't known:** a price or a cart that didn't load says so, with Try again,
  and is never $0 or an empty cart. A wine whose add failed no longer counts in the
  subtotal or the number of items.
- **must, a drawer of your own:** check `line.priceStatus` before showing
  `line.unitPrice`, and any total beside it, and offer the cart's `retryRead()`. The
  same goes for `cart.subtotalFailed` and `cart.subtotal`. `CartSidebar` does all of this
  for any `mapLine`.

"The cart drawer" below has the details.

**What a site's developer does for 0.22.0.** Do it before the winery switches custom prices
on.

- **may, the setting:** `showCustomerPrices: true` in the one `storefrontApi` value that all
  islands share says that the site shows customers their own prices. The first panel, card
  or `useCustomerSession()` that starts the page's session read settles it for the whole
  page, on or off. An island that says otherwise follows, and the console warns.
  Without it the wine page and the list cards wait for nothing, ask for nothing more and
  show the prices they show now, whatever the winery has switched on and also when the
  sign-in can't be read. Set it last, after the changes below: from then on every price
  waits for the page's one session read.

With the setting, this comes by itself for a site on the store's sign-in:

- the wine page, in `PurchasePanel` and `PurchasePanel.Summary`;
- the drawer, in `CartSidebar`.

What must change:

- **must:** set both `@bonafide/store-kit` and `@bonafide/store-ui` to `^0.22.0`.

And where the site has it:

- **must, own list cards:** they show retail to everyone until they use `useCustomerPrice`
  for the price, `CustomerPrice` (store-ui) or your own markup to show it, and pass
  `customerPrice` to `usePurchaseAction` for the add. The README has the card in full.
- **must, prices in the built pages** (a wine page or a list): take them out of the HTML.
  They show before any script runs, so a customer would see retail first.
- **must, a panel that arranges `PriceLabel`, `Price` and `RetailPrice` itself:** add
  `PurchasePanel.RetailBeside` and `PurchasePanel.PromotionLine`, or retail and the
  promotion are missing.
- **must, a panel that prints `view.summary.price` itself:** it is empty while the price
  loads or didn't. Read `view.summary.shown` (`loading`, `failed`, `retail` or `own`) and
  offer `retryPrice()`. `summary.retailNote` and `summary.promotionNote` are the two texts.

A site that still holds its own sign-in (`session` or `customerContextApi`) moves to the
store's sign-in first; its wine page is as it was.

**Known limit.** A bottle that is still being added at the moment of Sign out can stay in
the browser. The next version fixes it.

What breaks in TypeScript, with or without the setting:

- **must, a `CustomerContextClient` of your own** (a mock, for one): add
  `fetchBasePrices(variationIds)`. It may answer null.
- **must, code that reads `cartSubtotalCents` of a `checkout_started` event**
  (`CheckoutStartedInput`): it can be missing, while an amount in the cart isn't known.

The rest of this entry says what is different. What it says of the list cards and the wine
page is for a site with the setting.

The list cards:

- **may:** `useCustomerPrice({ storefrontApi, variationIds })` gives a card what to show, by
  the wine page's rules. Cards that appear together share a request (`POST /pricing/base`,
  up to 500 sizes in each); cards that come later, as with Load more, make another, and a
  page that was left or hidden asks again. Only for a signed-in customer of a winery with
  custom prices.
- **may:** `CustomerPrice` shows it: "Your price $40" with "Retail price $48" beside it, or
  the lowest price with "from". A promotion is not named on a card.
- **may:** a price that didn't load says so on its card, and one Try again asks for all of
  them, in requests of up to 500 sizes. For one message above the list instead, use
  `useFailedPrices` there and `hideFailed` on the cards. Products that didn't load are the
  site's to read again on that Try again; the README shows it.
- **notice:** a list page that used no sign-in before now makes the page's one session read,
  and its cards name no amount until it has answered.

The wine page:

- **notice:** a purchase panel on the store's sign-in names no amount until the page's one
  session read has answered, so the built page has none either. When that read fails, every
  visitor reads "The price didn't load." with Try again. Before, the panel showed retail.
- **notice:** where the winery has custom prices switched on (`customPricesEnabled` in the
  store's session answer), a signed-in customer never sees retail first: the price waits for
  their own, six seconds at most with the session read, and then says that it didn't load.
  The wine can be added all the same. For every other signed-in customer nothing changes.
- **notice:** an own price reads "YOUR PRICE $40" with "Retail price $48" beside it, and a
  promotion on it has its own line: "Harvest sale: $8 off. You pay $32." Nothing is crossed
  out. `PurchasePanel` and `PurchasePanel.Summary` do this without a change.
- **notice:** on those pages the customer's prices, the drawer's too, are hidden when the
  page is left or its tab is hidden, and come back once one session read says that the same
  customer is signed in and each has been read once more: the wine page's price, the
  cards', the cart (with its quote while the drawer is open), and what
  `useCustomerCommerce` and `useVariationCommerce` give. For another customer, or none, the
  page reloads, and also when the winery has turned the switch on or off meanwhile.
- **notice:** prices answered as to a visitor (`signedIn: false`), while the page shows a
  customer, are not shown as theirs: they didn't load, and the session is read again.
- **may:** style the new lines with the classes `retailBeside`, `promotionLine`,
  `priceFailed` and `priceRetry`. Without them the first two take `priceUnit` and
  `savingsNote`.

The cart drawer:

- **notice:** a purchase panel on the store's sign-in hands the cart the price it read for
  this customer, before promotions. Before, it handed over retail, and the drawer said $48
  where the page said $40. When that read fails it hands over no price.
- **notice:** analytics: `price_cents` on `product_added_to_cart` and
  `cart_subtotal_cents` on `checkout_started` follow the price this customer sees, before
  promotions. Before, a wine added on the page counted as retail. While an amount in the
  cart isn't known, `checkout_started` leaves `cart_subtotal_cents` out.
- **notice:** adding a size that is already in the cart gives its line the price the page
  shows. Before, only tickets did.
- **notice:** the drawer shows the store's cart whole (lines, quantities, prices and the
  quote): when it opens, and once after the shopper's changes, however many
  (an add costs one more cart request than before). That includes a change made in another
  tab. Before, a line added on the page kept the page's price until a reload.
  `cartStore.refresh()` and `pg:cart-refresh` read it every time too. Before, only the
  first read counted.
- **notice:** a price that isn't known is never $0. The line waits, or says "The price
  didn't load." with Try again, and the subtotal shows only when it is known, so
  not while the cart loads. Checkout stays open. When the cart can't be read after a
  change, the lines keep their prices and Try again stands in the subtotal's place. A
  cart that can't be read at all says "Your cart didn't load." with Try again.
- **notice:** a change that was stored stays when the cart can't be read after it. Before,
  the line said "Could not save this change", and changing it could add the wine twice.
  An add counts as stored also when its answer breaks off.
- **notice:** a change of quantity or a removal that failed shows what the store has, with
  its message, and checkout is open again, once the cart was read again. Before, the line kept the refused quantity and
  held checkout back. A failed add and a refused ticket still do.
- **notice:** a change that failed without a text from the store, or because the store
  itself failed, says "This change wasn't saved. Try again." Before, the drawer showed the
  technical message. A text the store writes for the shopper, such as a limit, is shown as
  before.
- **notice:** a wine whose add failed stays in the drawer with its message, but counts in
  neither the subtotal nor the number of items. Before, it did.
- **notice:** a cart or a quote that doesn't answer within 10 seconds didn't load.
- **may**, for a drawer of your own: leave checkout open for a line whose
  `lineSync[id].canCheckout` is set, and leave a line with `lineSync[id].notAdded` out of
  a total you add up yourself (`cart.subtotal` and `cart.itemCount` already do).
- **may**, for a cart adapter of your own: `writeQuantity(lineId, quantity)` writes without
  reading the cart, which saves a request. `updateItem` and `removeItem` work as before.
- **may:** reword the new sentences with `priceFailedMessage`, `cartFailedMessage` and
  `retryLabel`.

## [0.21.0] - 2026-12-29

To upgrade a site (details below):

- **must:** set both `@bonafide/store-kit` and `@bonafide/store-ui` to `^0.21.0`.

No other code change is needed, unless the site gives its cart adapter its own
`tokenStorage`.

Sign out now moves the cart into the customer's account (WINE-8683). A site that
already calls `customerSessionStore.signOut()` needs no code change.

- **notice:** `signOut()` sends the token of the cart on this page, and the store
  keeps those bottles in the customer's account. Before, they were lost to the
  customer. This needs the store's API of December 29, 2026; an older one still
  signs out, without moving the cart.
- **notice:** when nobody was signed in on the store any more, the first sign-out
  leaves the cart on the site. Before, it was emptied.
- **notice:** after a sign-out the drawer is empty and the customer's prices and
  memberships are gone from the page at once, also when the page doesn't reload.
  Before, they stayed until the reload.
- **notice:** after a sign-out, the site's other open tabs that show a signed-in
  customer reload, on pages that read the session (a purchase panel or
  `useCustomerSession()`). A signed-in page that comes back with the Back button
  reads the session again, and reloads when that customer is no longer signed in.
- **notice:** two presses on Sign out at once send one request.
- **notice:** a sign-out whose answer breaks off fails, with `code`
  `incomplete_answer`. A `503` no longer means that the customer is still signed
  in: part of the sign-out may have happened. Say "We couldn't sign you out. Try
  again." and keep the button; signing out again is safe.
- **notice:** a site that gives its cart adapter its own `tokenStorage` must pass that
  adapter to `cartStore.configure()` for the sign-out to find the token. Before, the
  sign-out emptied the storage of every adapter on the page.
- **may:** `logout()` of `createStorefrontAuthClient()` takes the cart token and
  returns what became of the cart in `cart`.

The cart drawer tells a signed-in customer about items in their own cart on the store
(WINE-8698).

- **notice:** `CartSidebar` shows "You have 2 items saved in a separate cart." with the
  link "View saved cart", on pages that read the session. It asks the store each time
  the drawer opens. A store that doesn't have `GET /carts/saved` yet shows no line.
- **may:** reword it with `savedCartMessage` and `savedCartLabel`. A drawer of your own
  can call `cartStore.readSavedCart()`.

## [0.20.0] - 2026-12-23

To upgrade a site (details below):

- **must:** set both `@bonafide/store-kit` and `@bonafide/store-ui` to `^0.20.0`.
- **must:** in your own cart drawer or cart page, take promotions off the subtotal.
- **must:** in code that covers every cart error, add the new ticket refusals.

A site that uses the kit's `CartSidebar` as it is and doesn't cover every cart
error changes only the two versions.

Sites can now have event pages and sell tickets through the same cart as wine
(WINE-7897, WINE-7898). A site without events ships no event page or ticket panel.
Its cart code grows a little, and the catalog reader now carries the event shape.

- **must:** if your code covers every `CartErrorCode` or every `CartRefusal`
  `reason` (an exhaustive `switch` or `Record`), add `ticket_refused` and the five
  `ticket_*` reasons. Nothing else about events needs a code change.
- **may:** read events at build time with `listEvents()` and `getEvent(id)` on the
  reader from `@bonafide/store-kit/catalog`, and build pages from the new
  `@bonafide/store-kit/events` (`eventPageOf`, `fetchTicketRead`, `eventView`).
  Publish them only once the store's API answers `GET /events`: until then the
  pages say that sales have closed.
- **may:** sell the tickets with `EventTickets` from the new
  `@bonafide/store-ui/events`. Pass `ticketCopy={ticketCartCopy}` to `CartSidebar`,
  and pass `event` on in a custom `mapLine`. Publish it only once the store's cart
  accepts tickets, a separate platform release from `GET /events`.
- **notice:** the platform sends no change event for events yet. Rebuild event
  pages on a schedule.
- **notice:** two adds pressed at once in a browser with no cart now share one new
  cart. Before, each made its own and one line was lost. When that cart does not
  come within 10 seconds, the waiting adds fail and the next add tries again.
- **notice:** keyboard focus in the cart drawer stays where it is when a quantity
  changes. Before, it jumped to Close on every change of the cart.
- **notice:** a cart line that failed no longer keeps its error once a later add
  of the same line succeeds.
- **notice:** a line taken away with minus at quantity one comes back with its
  error when the store fails to remove it (WINE-8006). Before, it stayed hidden and
  checkout stayed disabled until a reload.
- **notice:** the cart drawer takes a promotion off once (WINE-8004). Before, it
  took it off twice after a page reload, and at once when the product page had
  shown a promotion's price, such as a member's, so its total was too low. A line
  now has its catalog price, and a member's price shows as a saving under the
  subtotal.
- **notice:** the drawer's subtotal, saving and total come from one checkout
  quote. When a price changed since the page read it, the line keeps the page's
  price until a reload and the amounts below are the store's. While a quote is
  pending or after it failed, the drawer adds up the lines and shows no saving.
  If your site passes its own `promotions` to `CartSidebar`, the footer is added
  up from the lines and those promotions' `savings`, not taken from the quote.
- **must:** if your site has its own cart drawer or cart page, change it before you
  upgrade, or use the kit's `CartSidebar`. `line.unitPrice`, a line total made from
  it (`line.unitPrice * line.quantity`) and `cart.subtotal` are now before
  promotions. After a reload they had promotions taken off. Without a change, a $52
  bottle that costs $46.80 with a promotion shows as $52 and nothing says $46.80.
  Take each `cart.promotions[].savings` off the subtotal, and show the saving and the
  total. While `cart.quote` is there, its `subtotal` and `savings` are the store's
  own amounts: use those. A custom `mapLine` must not lower `unitPrice` for a
  promotion.
- **may:** if your site builds its own cart add, send the catalog price as
  `display.unitPrice`, also for a member. With a member's price there, the line
  shows less than the subtotal under it.
- **notice:** two analytics amounts changed. Compare them with older figures with care:
  - `price_cents` on `product_added_to_cart`: the catalog price. Before, it was the
    member's or promotion's price when the product page showed one.
  - `cart_subtotal_cents` on `checkout_started`: the lines at their catalog prices.
    Before, it had promotions taken off after a reload or after such an add.
  - `price_cents` on `product_viewed` has not changed: it was the catalog price.

## [0.19.0] - 2026-12-20

- **must:** set both `@bonafide/store-kit` and `@bonafide/store-ui` to `^0.19.0`.
- **may:** use the native `wineName` and `vintageKind` fields on catalog products.
  `@bonafide/store-kit/catalog` exports the `VintageKind` type and
  `vintageKindSchema` for `year` and `non_vintage` (#29).
- **notice:** the winery site deployment guides now cover Cloudflare Artifacts
  and Workers Builds (#28).

## 0.18.0

Sites can now read storefront clubs at build time for live pages and on
demand for previews. Existing sites need no code changes.

- **must:** set both dependencies to `^0.18.0` (`"@bonafide/store-kit":
  "^0.18.0"`, `"@bonafide/store-ui": "^0.18.0"`).
- **may:** use `listClubs()` and `getClub(slug)` on the reader returned by
  `createCatalogReader` from `@bonafide/store-kit/catalog`. The same entry
  point exports `PublicClub`, `PublicClubType`, `PublicClubReleaseCadence`
  and `PublicClubBenefitLine`.
- **notice:** include `club.changed` in the rebuild digest for club pages.
  Changes to the default storefront or site domains do not yet emit this
  event (WINE-7574). When the default storefront changes, manually rebuild
  club pages for both the old and new default storefronts.

## 0.17.0

Sites can now read products and collections from Bonafide at build time for
live pages and on demand for previews. Existing sites need no code changes.

- **must:** set both dependencies to `^0.17.0` (`"@bonafide/store-kit":
  "^0.17.0"`, `"@bonafide/store-ui": "^0.17.0"`).
- **may:** import `createCatalogReader` from `@bonafide/store-kit/catalog` to
  list products and collections or look them up by slug. The same entry point
  exports `getWineDisplayName` and `formatWineVintage` for display.

## 0.16.0

The kit stops reading the store's `grant`. Its `name` is the entitlement's source
code (`public`, `offer`, `request`, `release`, `manual`), not a release name, and
the store merges a customer's purchase grants on a wine into one limit, named
after the first grant only. The purchase panel's notes now read the quantity
limit alone. It is a minor release because exports are removed (the **must**
below).

- **must:** set both dependencies to `^0.16.0` (`"@bonafide/store-kit":
  "^0.16.0"`, `"@bonafide/store-ui": "^0.16.0"`).
- **must:** `VariationAvailability` has no `grantContext`. Delete
  `grantContext: …` from any object you type as `VariationAvailability`, such as
  a test fixture.
- **must:** `PurchasePanel.GrantName` and `PurchasePanelView.grantName` are
  removed. A release name for display belongs in the CMS.
- **notice:** a shopper whose quantity limit is used up (the read says
  `available: 0` on a limit above 0, or a newer cart error does) reads "You've
  reached your allocation limit." on both lenses, under the "0 OF 6 BOTTLES
  REMAINING" row. When the panel can't be bought, that row now also follows a
  cart error's limit, as the note does, so the two never disagree. Before,
  the sentence named the grant, so shoppers read "…for the public." or "…for the
  offer."; with no name they read "This wine is not currently available for
  purchase." (retail) or "Not in your current allocation" (allocation). Every
  other unavailable or not-allocated case keeps its copy.
- **may:** `LIMIT_REACHED_NOTE` is exported from `@bonafide/store-kit/pdp` with
  the panel's other copy.

## 0.15.0

Three places where the kit had drifted from the live Storefront API. It is a
minor release because some exported types widen (the **must** below); a site
that does not switch exhaustively on them changes only its dependency range.

- **must:** set both dependencies to `^0.15.0` (`"@bonafide/store-kit":
  "^0.15.0"`, `"@bonafide/store-ui": "^0.15.0"`): under 0.x, `^0.14.0` does not
  take 0.15.0. Run `pnpm install` and commit `package.json` with
  `pnpm-lock.yaml`.
- **must,** only for a site that switches exhaustively on these types (a
  `switch` with no `default`, or a `Record` keyed by them): add the new values
  to `CustomerMembership['status']` and to the not-sold-here `cause`
  (`StorefrontNotSoldHereCause`, on `StorefrontPurchase`, `CartAddProblem` and
  `CardPurchase`), or it will not compile.
- **notice:** club members whose membership is skipping a release or on hold
  keep their member prices and purchase access. The store now reports those
  memberships as `skipping_release` and `on_hold`, which the kit did not know,
  and one such membership made it drop the shopper's whole purchase-context
  read: member prices, purchase access and memberships, as if they were signed
  out. The kit now reads every membership status, and a membership it cannot
  read at all (an empty club name, say) is left out rather than failing the
  read. Every status the kit knows makes the shopper a member: `active`,
  `skipping_release`, `on_hold`, and `paused` and `hold_manual`, which stores on
  an older platform build still send. A member shows the "SIGNED IN · CLUB"
  badge, passes an allocation store's members-only gate and sees no club
  upsell. This is new for `paused` and `hold_manual`, which until now counted
  as no member. What a member may buy, and at what price, is still the store's
  answer: a member skipping a release or on hold whom the store does not
  allocate a wine sees "Not in your current allocation", not the members-only
  gate. `CustomerMembership.status` adds `skipping_release`, `on_hold` and
  `unrecognized` (a status the kit does not know yet, with the store's word in
  `platformStatus`; it grants nothing). New: `isRecognizedMembership(membership)`
  and `membershipStatusOf(status)`.
- **notice:** a product whose every variation needs a modifier (an option the
  cart add cannot send) no longer shows an Add button the store then refuses.
  The product read says it is not sold here (`cause: 'requires_modifiers'`), and
  it plans as `not-sold-here` like a reservation, a ticket or an on-premise-only
  product. A cause or a way of selling the kit does not know, or a descriptor it
  cannot read, is now not sold here too (`cause: 'unrecognized'`, with what the
  store sent in `platform`), where before it was dropped and the product offered
  as an ordinary add. A fixed bundle the kit cannot read is still an ordinary
  add, as the store adds it. Prices, amounts and counts the spec types as
  numbers are no longer required to be whole, so a sellable gift card or
  bundle is not hidden by a fractional value. A site that words its own "not
  sold here" copy by `cause` should word `requires_modifiers` and
  `unrecognized` too.
- **notice:** orders record where the shopper came from. Checkout sent the
  stored UTMs under a `utm` key that the store ignores, so every order from the
  cart was recorded as Direct. It now sends the store's `attribution`: the
  touch's UTMs, the external referrer's hostname and the path of the page it
  landed on (`checkoutAttributionOf`). Ad click IDs, the full referrer URL and
  short codes are not sent: the kit stores only an ad click's network, never
  its ID, and the referrer's hostname. So a paid click that arrives without
  UTMs is recorded by its referrer, as Organic Search from `google.com` or
  Organic Social from `facebook.com`, not as Paid Search or Paid Social; tag
  ads with `utm_medium` (`cpc`, `paid_social`) to record them as paid. The
  checkout URL still carries the UTMs.
- **notice:** a custom cart adapter's `createCheckout` now gets
  `{ utm?, acquisition }` (the whole stored touch) where it got `{ utm }` or
  nothing, and gets it for a direct visitor too. An adapter that forwards its
  input as is to `POST /checkout/session` now sends `acquisition`, which the
  store refuses (400): send the store's `attribution` instead, built with
  `checkoutAttributionOf(input.acquisition)` from `/utm`, or strip
  `acquisition`. The REST adapter (`/api/cart/checkout`) sends the same body as
  before, `{ utm }` or `{}`.

## 0.14.0

`@bonafide/storefront-kit` is renamed `@bonafide/store-kit`, to match
`@bonafide/store-ui`. Only the name changes: the exports and the code are
0.13.0's, so no behaviour changes.

### Changed

- **Package name:** `@bonafide/storefront-kit` is `@bonafide/store-kit`, with
  the same subpath exports (`@bonafide/store-kit/react`, `/cart`, `/pdp`,
  `/storefront-api`, …). 0.11.0 to 0.13.0 of `@bonafide/storefront-kit` stay on
  npm, deprecated; there are no later versions of it.
- The package's folder is `packages/store-kit`, and its release tarball is
  `bonafide-store-kit-<version>.tgz`.
- `store-ui`'s peer is `@bonafide/store-kit` `^0.14.0`.

### Upgrading a site from 0.10.0

- **must:** follow the 0.11.0 entry's "Upgrading a site from 0.10.0" steps with
  `@bonafide/store-kit` in place of `@bonafide/storefront-kit` and
  `@bonafide/store-ui` in place of `@bonafide/winery-ui`, at `^0.14.0`:

  ```jsonc
  "@bonafide/store-kit": "^0.14.0",
  "@bonafide/store-ui": "^0.14.0"
  ```

  Rename `@pretty-good/storefront-kit` imports to `@bonafide/store-kit`, and
  `@pretty-good/winery-ui` imports to `@bonafide/store-ui`. A search of the site
  for `@pretty-good/`, `winery-ui` and `storefront-kit` should then find
  nothing. `storefront-api` stays: it is the subpath for the Storefront API
  clients, not the package name.
- **notice:** the 0.13.0 entry's cart sidebar changes.

### Upgrading a site from 0.11.0

- **must**
  - Replace both dependencies: `@bonafide/storefront-kit` with
    `"@bonafide/store-kit": "^0.14.0"`, and `@bonafide/winery-ui` with
    `"@bonafide/store-ui": "^0.14.0"`.
  - Rename every import of `@bonafide/storefront-kit` (and its subpaths) to
    `@bonafide/store-kit`, and of `@bonafide/winery-ui` to `@bonafide/store-ui`,
    and any config that names them (the same places as in the 0.11.0 steps,
    such as Vite `optimizeDeps` and `pnpm-workspace.yaml` `overrides`).
  - Run `pnpm install` and commit `package.json` with `pnpm-lock.yaml`. A
    search of the site for `winery-ui` and `storefront-kit` should then find
    nothing; `storefront-api` is fine.
- **notice:** the 0.13.0 entry's cart sidebar changes.
- **notice:** Dependabot's `@bonafide/*` group proposes bumping only
  `storefront-kit` to 0.13.0, its last version, as in the 0.12.0 notice.
  Merging that leaves `winery-ui`'s `^0.11.0` peer unmet. Close it and make the
  change above by hand.

### Upgrading a site from 0.12.0 or 0.13.0

- **must**
  - Replace the `@bonafide/storefront-kit` dependency with
    `"@bonafide/store-kit": "^0.14.0"`, and set `@bonafide/store-ui` to
    `^0.14.0`.
  - Rename every import of `@bonafide/storefront-kit` to `@bonafide/store-kit`,
    subpaths included (`@bonafide/storefront-kit/react` is
    `@bonafide/store-kit/react`, `@bonafide/storefront-kit/storefront-api` is
    `@bonafide/store-kit/storefront-api`), and any config that names it (the
    same places as in the 0.11.0 steps, such as Vite `optimizeDeps` and
    `pnpm-workspace.yaml` `overrides`).
  - Run `pnpm install` and commit `package.json` with `pnpm-lock.yaml`. A
    search of the site for `storefront-kit` should then find nothing;
    `storefront-api` is fine.
- **must:** close, not merge, Dependabot's `@bonafide/*` group PR that bumps
  `store-ui` to 0.14.0 while the site still depends on
  `@bonafide/storefront-kit` (which has no 0.14.0; from 0.12.0 the same PR also
  bumps it to 0.13.0). pnpm installs the missing `@bonafide/store-kit` peer by
  itself, so the site ends up with two copies of the kit, each with its own cart
  and customer session. Install, build and CI pass, but purchase-panel adds go
  to a different cart from the site's cart sidebar. Make the change above by
  hand instead.
- **notice:** from 0.12.0, the 0.13.0 entry's cart sidebar changes.

## 0.13.0

- **notice:** the cart sidebar shows what the store's checkout quote takes off.
  Each money-off promotion carries its amount, and whenever the quote reports a
  saving the footer adds "You save" and a Total row: the subtotal less what the
  promotions take off, captioned "Before shipping and tax", since shipping and
  tax are priced at checkout. While the cart is being edited, the saving and
  the Total are withheld until the quote for the edited cart arrives. A
  free-shipping perk still shows with no amount, and with no saving the footer
  is unchanged. Cart lines keep their catalog prices. No code change needed.
  The total is worked out from the lines as the sidebar shows them, so a site
  whose `mapLine` lowers a line's `unitPrice` for a promotion the quote also
  counts would take that saving off twice.
- **notice:** a custom cart adapter without `getPromotions` shows the
  promotions on its write responses by name and nudge, with no amount. An
  amount comes only from a quote (`getPromotions`) or the `promotions` prop.
  The kit's storefront API adapter quotes, so sites on it see no change.

## 0.12.0

`@bonafide/winery-ui` is renamed `@bonafide/store-ui`. Only the name changes:
the exports and the code are 0.11.0's, so no behaviour changes.

### Changed

- **Package name:** `@bonafide/winery-ui` is `@bonafide/store-ui`, with the same
  exports. 0.11.0 of `@bonafide/winery-ui` stays on npm, deprecated; there are
  no later versions of it.
- The release tarball is `bonafide-store-ui-<version>.tgz`.
- `store-ui`'s peer is `@bonafide/storefront-kit` `^0.12.0`.

### Upgrading a site from 0.10.0

- **must:** follow the 0.11.0 steps below with `@bonafide/store-ui` in place of
  `@bonafide/winery-ui`, at `^0.12.0`:

  ```jsonc
  "@bonafide/storefront-kit": "^0.12.0",
  "@bonafide/store-ui": "^0.12.0"
  ```

  Rename `@pretty-good/storefront-kit` imports to `@bonafide/storefront-kit`,
  and `@pretty-good/winery-ui` imports to `@bonafide/store-ui`. A search of the
  site for `@pretty-good/` and for `winery-ui` should then find nothing.
- **notice:** nothing; the code is unchanged.

### Upgrading a site from 0.11.0

- **must**
  - Replace the `@bonafide/winery-ui` dependency with
    `"@bonafide/store-ui": "^0.12.0"`, and set `@bonafide/storefront-kit` to
    `^0.12.0`.
  - Rename every import of `@bonafide/winery-ui` to `@bonafide/store-ui`, and
    any config that names it (the same places as in the 0.11.0 steps, such as
    Vite `optimizeDeps` and `pnpm-workspace.yaml` `overrides`).
  - Run `pnpm install` and commit `package.json` with `pnpm-lock.yaml`. A
    search of the site for `winery-ui` should then find nothing.
- **notice:** Dependabot's `@bonafide/*` group proposes bumping only
  `storefront-kit` to 0.12.0, because `@bonafide/winery-ui` has no 0.12.0.
  Merging that leaves `winery-ui`'s `^0.11.0` peer unmet. Close it and make the
  change above by hand.

## 0.11.0

The kit is published on public npm as `@bonafide/storefront-kit` and
`@bonafide/winery-ui`. The packages were `@pretty-good/storefront-kit` and
`@pretty-good/winery-ui`, installed by GitHub Release tarball URL; the
`@pretty-good` scope on npm is not ours. Only the names and the install path
change: the code is 0.10.0's, so no behaviour changes. Releases up to 0.10.0
stay on GitHub Releases under the old names and are not on npm.

### Changed

- **Package names:** `@pretty-good/storefront-kit` is `@bonafide/storefront-kit`,
  `@pretty-good/winery-ui` is `@bonafide/winery-ui`. Subpath exports are
  unchanged (`@bonafide/storefront-kit/react`, `/cart`, `/pdp`, …).
- **Install:** from npm by version range. Each release is still a GitHub Release
  with the same tarballs (`bonafide-storefront-kit-<version>.tgz`,
  `bonafide-winery-ui-<version>.tgz`) and `SHA256SUMS`.
- `winery-ui`'s peer is `@bonafide/storefront-kit` `^0.11.0`.
- The packages' `license` field is `SEE LICENSE IN LICENSE`, the file each
  tarball already carries; the terms are unchanged.

### Upgrading a site from 0.10.0

- **must**
  - Replace both dependency entries (a release URL or a `file:` path) with npm
    ranges, and remove the old names:

    ```jsonc
    "@bonafide/storefront-kit": "^0.11.0",
    "@bonafide/winery-ui": "^0.11.0"
    ```

    A site that uses `winery-ui` keeps listing `storefront-kit` itself.
  - Rename every import of `@pretty-good/storefront-kit` and
    `@pretty-good/winery-ui` (and their subpaths) to `@bonafide/…`, in `src`,
    tests, stories and scripts.
  - Rename them in any config that names the packages: Vite `optimizeDeps`,
    `ssr.noExternal` and `resolve.dedupe` (in `astro.config.mjs` or
    `vite.config.*`), vitest config (`server.deps.inline`, aliases, mocks),
    Storybook config (`.storybook/main.ts`, `preview.ts`), Tailwind `@source`
    globs over `node_modules/@pretty-good/**`, and `pnpm-workspace.yaml`
    `overrides`.
  - Add to `pnpm-workspace.yaml`, so pnpm installs a kit release the day it is
    published instead of a day later (`minimumReleaseAge`):

    ```yaml
    minimumReleaseAgeExclude:
      - '@bonafide/*'
    ```

  - Run `pnpm install` and commit `package.json` with `pnpm-lock.yaml`. A
    search of the site for `@pretty-good/` should then find nothing.
- **notice:** nothing; the code is unchanged.

## 0.10.0

The kit plans every kind of add from the product read: a product, a fixed
bundle, a gift card and a configured bundle, so paco and maha share the gift
card and pick-your-own logic. README "Gift cards and configured bundles" has the
details. Nothing a site compiles against is removed.

### Added

- `/pdp`: `planCartAdd({ seed, product, order? })`.
  - Returns `{ ok: true, input }` or `{ ok: false, problem: CartAddProblem }`, typed by the order: a `GiftCardOrder` plans a `GiftCardAddInput`, a `ConfiguredBundleOrder` a `ConfiguredBundleAddInput`, no order an `AddToCartInput`.
  - A product (or no descriptor) is the add `buildStorefrontCartProduct` gives, unchanged.
  - A fixed bundle is that add with its wines in `display.components`.
  - A configured bundle resolves the order's `picks` (`resolveBundleChoices`) at the order's `expectedUnitPriceCents`, else the kit's price, captioned with the chosen wines. It is added as the read's default variation; without one it is `no-sellable-variation`.
  - A gift card checks the order's amount (`checkGiftCardAmount`), requires a recipient email that passes zod's `z.email()` (the platform's check) and a message within `messageMaxLength`, and trims both.
  - Bundle captions name a wine `<product> — <variation title>` when the read gives a title, as the platform names such a line, else by the product name.
  - `CartAddProblem`:
    - `product-unread`
    - `not-sold-here`
    - `needs-order`
    - `order-mismatch`
    - `no-sellable-variation`
    - `gift-card-order-refused`, with every `GiftCardOrderIssue`
    - `bundle-choices-refused`, with the `BundleChoicesRefusal`

    It never substitutes an amount or a wine.
  - Types: `CartAddPlan`, `CartAddPlanInput`, `CartAddOrder`, `GiftCardOrder`, `ConfiguredBundleOrder`, `GiftCardOrderIssue`, `CartAddProblem`.
- `/pdp`: `checkGiftCardOrderFields(order, { messageMaxLength? })`, the planner's recipient-email and message rule for a form to run before any store read. It returns the same `GiftCardOrderIssue`s.
- `/pdp`: `planCardPurchase(seed, product)`, what a product card's button does: `add`, `open-product-page` (a gift card, a configured bundle), `not-sold-here` or `unavailable`. Each arm for a read product carries `viewedProduct`. It needs the product detail read: the list read carries no `purchase`. Type `CardPurchase`.
- `/pdp`: `ResolvedCartProduct.purchase`, the read's descriptor, and `ResolvedCartProduct.viewedProduct`, what `product_viewed` reports for it. Type `ViewedProduct`.
- `/react`: `usePurchaseAction`'s `viewedProduct` option, reported as the card's `product_viewed` while it has no `input`.
- `/react`: `usePurchasePanel().purchase`, the same.
- `/cart`: picker rules for one choice group: `canAddBundleUnit`, `maxBundleUnitsFor`, `isBundlePickComplete` and `BundleGroupRules`.
- `/cart`: `AddToCartInput.display.components`, a fixed bundle's wines for the optimistic line's caption.
- `/analytics`: `productAddedToCartEvent(input)`, the `product_added_to_cart` event `useAddToCart` sends, for a page that adds through `cartStore` itself. Type `ProductAddedToCartInput`.

### Changed

- **`buildStorefrontCartProduct` and `resolveCartProduct`** give no add (`null`) for a gift card, a configured bundle or a product not sold here. Before, they gave a plain variation add, which the platform refuses (`gift_card_requires_gift_line`, `configuration_required`).
- **A fixed bundle's add** carries its wines, so its line is captioned as soon as it is added, not when the platform answers.
- **The platform owns a bundle line's caption once the add is answered.** The cart store replaces the caption an add showed with the components of the line the platform wrote (before, it only filled a line that had none). A platform line without components keeps the add's caption.
- **A gift-card or configured-bundle line is titled by the platform.** `planCartAdd` titles it with the store's product name (the seed's title only when the product has none), and the settled line takes the platform's title. A product or fixed-bundle line keeps its CMS title, as before.
- **`usePurchaseAction` takes any `CartAddInput`.** A product add behaves as before.
  - A configured bundle's `quantityInCart` counts the line with its choice.
  - A gift card is never in the cart.
  - `resolve-commerce` checks only a product add's variation.
- **`cardProductView`** takes any `CartAddInput`: a gift card or a configured bundle reports its `productSlug`. With no input it reports an optional `viewedProduct`.
- **A panel with no add** (a gift card, a configured bundle, a product not sold here, no priced variation) reports `product_viewed` with the read's slug and price: a configured bundle's base price, the default variation's otherwise, none for a gift card.
- **A gift card's or configured bundle's `product_viewed`** (panel or card) reports the store's product name, the name its `product_added_to_cart` reports; every other product keeps the CMS title. No view reports a blank `product_name`; it is left out.
- **A cart write answered after `cartStore.configure({ adapter })`** (as `CartRuntime` does on navigation) is dropped: it adopts no line id, changes no title or caption, and settles nothing.
- **A gift-card or configured-bundle panel** suggests no alternative wine and reads none. A panel for a product not sold here verifies its suggestion, like any panel whose wine cannot be bought.

### Upgrading a site from 0.9.1

- **must**, only if the site's code needs it: code that reads `UsePurchaseActionOptions.input` as an `AddToCartInput` narrows on `kind` first.
- **notice**
  - A card or panel on a gift-card, configured-bundle or not-sold-here product now shows UNAVAILABLE (a card) or `degraded` (a panel) before any click, where its add used to fail at the platform. Use `planCardPurchase` to link the card to the product page, and `usePurchasePanel().purchase` to show the page's own form.
  - A fixed bundle's cart line shows its `Includes:` caption at once. Its names are composed from the product read (`<product> — <variation title>`, else the product name). A wine the platform names by its unit (`<product> <unitName>`) reads differently for a moment, since the product read carries no unit, and takes the platform's name when the add is answered.
  - A configured bundle's caption, including one a site passed in `display.components`, is replaced by the platform's when the add is answered.
  - A gift-card or configured-bundle add's line, and its `product_added_to_cart` `product_name`, use the store's product name (paco's pair reads "2026 Holiday Pack", not its CMS title), so it no longer changes on the next cart read.
  - `product_viewed` on a gift-card panel reports no `price_cents` (it reported the default variation's price, e.g. maha's 2500).
  - `product_viewed` on a gift-card or configured-bundle panel reports the store's product name instead of the CMS title (paco's pair: "2026 Holiday Pack", not "Pick a Pair").
  - A product card on a gift card, a configured bundle or a product not sold here that builds its input with `buildStorefrontCartProduct` now gets `null` and reports no `product_viewed` (it reported one with the default variation's price). Pass `planCardPurchase(...).viewedProduct` to `usePurchaseAction` to keep it.
  - A panel for a product not sold here shows `degraded` and may show a verified alternative wine (it was `purchasable`, with an add the platform refused).
- **may**
  - Plan gift-card and pick-your-own adds with `planCartAdd`, and drive the button with `usePurchaseAction` (pass a `resolved` policy).
  - Replace a site's own picker limits with `canAddBundleUnit`, `maxBundleUnitsFor` and `isBundlePickComplete`.
  - Replace a site's own add event with `productAddedToCartEvent`.

## 0.9.1

- **notice:** the cart sidebar's footer labels the amount "Subtotal" instead of
  counting "N bottles". The count summed line quantities, so a two-bottle bundle
  counted as 1 and a gift card counted as a bottle. The wishlist split row still
  counts requested bottles. No code change needed.

## 0.9.0

Gift cards and configured (pick-your-own) bundles can be added to the cart,
against the public storefront API v1. README "Gift cards and configured
bundles" and `docs/winery-store-requirements.md` §5 and §9 have the details.

### Added

- `/cart`:
  - `CartAddInput`, the add as a tagged union:
    - `AddToCartInput`: the product add, unchanged, with an optional `kind: 'product'`.
    - `GiftCardAddInput`: `kind: 'gift-card'`.
    - `ConfiguredBundleAddInput`: `kind: 'configured-bundle'`.
  - `BundleChoice`.
  - `CartAddResult`: the cart, plus `addedLineId` for a gift-card or configured add.
- `/cart`: `resolveBundleChoices(purchase, picks)`.
  - Matches a site's CMS picks (`{ productSlug, units }`) to a configured bundle's candidates by slug.
  - Returns the platform's `choices` and `expectedUnitPriceCents`, or a `BundleChoicesRefusal`:
    - `no-picks`
    - `invalid-units`
    - `slug-not-offered`
    - `slug-ambiguous`
    - `units-out-of-range`
    - `candidate-cap-exceeded`
  - It never substitutes another wine.
- `/cart`: `checkGiftCardAmount(purchase, amountCents)`.
  - Accepts only an amount in `purchase.amountsCents`.
  - Refuses any other with `amount-not-offered`. It never swaps in another amount.
- `/cart`: typed refusals.
  - `CartRefusal`, `CartConfigurationRefusal`, `CartNotOfferedCause` and `CartInputIssue`.
  - `cartRefusalOf(status, body)`.
  - `CartRequestError.refusal` and `CartErrorPayload.refusal`.
  - Every `data.reason` of a refused cart write maps to its own arm, with that reason's data. A 403 maps to `restricted` and a 409 to `cart_locked`. A reason the kit does not know is `unrecognized`.
  - The message is always the platform's.
- `/cart`: `cartAddRequestBody(input, idempotencyKey?)`, the pure add body.
- `/cart`: helpers for matching lines.
  - `bundleConfigurationKey`, `sameCartLineForAdd` and `optimisticAddLineId`.
  - `ApplyAddOptions`, for `applyAddItem`'s new `lineId`.
- `/cart`: line kinds on `CartLine`.
  - `giftCard?: CartLineGiftCard`
  - `configuration?: CartLineConfiguration`
  - `quantityFixed?: boolean`
- `/cart`: `CartLineView` gains `giftCard?` and `quantityFixed?`.
- `/cart`: `createStorefrontApiCartAdapter`'s new option `mintIdempotencyKey`. The default is `crypto.randomUUID()`.
- `/storefront-api`: `StorefrontProduct.purchase?: StorefrontPurchase`, from the product detail read. Its arms:
  - `product`
  - `fixed-bundle`
  - `configured-bundle`, with `choiceGroups` and their `candidates`
  - `gift-card`, with `amountsCents` and `messageMaxLength`
  - `not-sold-here`

  A descriptor the kit cannot read leaves `purchase` off and keeps the product.
- `/react`: `CartSidebar` and `CartSidebarView` take `recipientCaption`. `giftCardRecipientCaption` is the default.
- `/react`: `useAddToCart` takes any `CartAddInput`.
  - A gift card or configured bundle reports `product_added_to_cart` when its `productSlug` is given.

### Changed

- **Gift-card and configured-bundle adds settle when the platform answers.** The line appears at once. `cartStore.addItem` (and `useAddToCart`) resolves once the add is written. On a refusal:
  - the add rolls back: the line goes, or returns to its quantity before the add;
  - `cartStore` `error` is set;
  - the promise rejects with the refusal.

  A product add still resolves at once, as before.
- **Gift cards**
  - Each add is one card on its own line, and it never merges.
  - The adapter mints the `idempotencyKey` once per add and sends it unchanged on every retry of that add: the sign-in renewal retry and the fresh-cart retry after a rejected cart token.
- **Configured bundles** are a product add with a `configuration`. The same choice added again joins its line, and a different choice is its own line.
- **The cart read**
  - A gift card is an item with `issues: "gift_card"`. The kit reads it as `giftCard` + `quantityFixed`, with the amount from the item's price and the recipient from `giftRecipientEmail`.
  - Any item with `traits.quantityFixed: true` is `quantityFixed`.
  - A configured bundle is an item with a non-empty `configurationKey`. Its `configuration` is rebuilt from its components' `choice.chosenUnits`. Its caption is the 0.7.1 bundle caption.
- **The sidebar** draws a gift-card line (`giftCard` or `quantityFixed`) with Remove and no stepper, and `For <recipient>` under its name.
- **`cartStore.updateItem` on a `quantityFixed` line**
  - `0` removes the line with `DELETE`, because the platform refuses even `PATCH 0` on a card.
  - Any other quantity rejects with `quantity_fixed` and changes nothing.
- **`CartAdapter.addItem` takes a `CartAddInput`** and returns a `CartAddResult`.

### Upgrading a site from 0.8.0

- **must**, only if the site's code needs it:
  - **An exhaustive `switch` over `CartErrorCode`** needs the four new codes:
    - `configuration_refused`
    - `gift_card_refused`
    - `quantity_fixed`
    - `invalid_input`
  - **A site's own `CartAdapter`** compiles unchanged, because method parameters are bivariant. To sell gift cards or configured bundles, its `addItem` must handle the new kinds.
  - **A site that reads fields off a value typed as the add union** must narrow on `kind`. `AddToCartInput` itself is unchanged.
- **notice**, all on refused cart writes:
  - **Error codes change**, and the message stays the platform's:
    - `invalid_input` now maps to `invalid_input`; it was `invalid_quantity`.
    - `price_changed` maps to `price_changed`; it was the add's fallback, `item_unavailable`.
    - `component_line_fixed` maps to `quantity_fixed`.
    - The gift and configuration reasons have their own codes.
  - **`toCartErrorPayload`** now also carries `reason` and `refusal`.
  - **A product add never joins a gift-card or configured-bundle line**, even with the same variation.
- **may**
  - Sell gift cards and configured bundles: README "Gift cards and configured bundles".
  - Reword the recipient caption with `recipientCaption`.

## Upgrading a site from 0.7.0 to 0.8.0

The three releases before this changelog, from their commits.

### 0.7.1: a bundle is one cart line

- **notice**
  - The cart read keeps only items whose `parentItemId` is null, so a fixed bundle is one line, counted once in `itemCount` and the subtotal.
  - The sidebar's default `mapLine` captions it: `Includes: <wine> × <count> · …`. A custom `mapLine` must set `components` to show it.
- **may**
  - `includesCaption` on `CartSidebar`.
  - `bundleIncludesCaption` and `CartLineComponent` from `/cart`.

### 0.7.2: a site-supplied session for purchase panels

- **notice**
  - A retail panel shows `waitingListCta` only when given `waitingListHref`.
  - The pre-assembled `PurchasePanel`'s `unavailable` band also renders `WaitingListCta`.
- **may**
  - `session`, `customerContextApi` and `signInHref` on `usePurchasePanel`, `PurchasePanel` and `PurchasePanel.Root`. A retail denial then reads `members-only` or `not-allocated`.
  - `PurchasePanel.SignInCta`.
  - `PurchasePanelSession` and `PURCHASE_CONTEXT_DEADLINE_MS`.
  - `SIGN_IN_CTA_LABEL`, `NOT_ALLOCATED_NOTE` and `UNAVAILABLE_NOTE`.

### 0.8.0: a site's pages call the store directly, with the store's sign-in

- **must**
  - A retail `PurchasePanel.States` passes `membersOnly` and `notAllocated`. There is no fallback to `unavailable`.
  - An exhaustive `switch` over `CartErrorCode` adds `signed_out`.
- **notice**
  - **A panel given neither `session` nor `customerContextApi`**:
    - follows the page's one shared `GET /auth/session` (6 s deadline; `unknown` reads as signed out);
    - shows its buy button as pending until that read settles.

    A 0.7.x site that keeps its own session passes `customerContextApi` to its panels and to `CartRuntime`.
  - **`CartRuntime` without `customerContextApi`**:
    - sends cart requests with `credentials: 'include'`;
    - renews once on `401 token_expired`.

    With `customerContextApi` it keeps `omit`.
  - **Every cart request** uses `redirect: 'error'`.
  - **One `console.warn`** when a panel has `session` and `CartRuntime` has no `customerContextApi`.
- **may**
  - **The store's sign-in**:
    - `customerSessionStore` (`signIn`, `signOut`, `createSignInUrl`) and `createCustomerSessionStore`, from `/storefront-api`;
    - `CustomerSignOutError` and `CUSTOMER_SESSION_DEADLINE_MS`;
    - `useCustomerSession` from `/react`;
    - `DEFAULT_CART_TOKEN_STORAGE_KEY` from `/cart` and `TOUCH_QUERY_PARAMS` from `/utm`.
  - **Moving to it** deletes a site's `/api/auth/*` and `/api/store/*` routes, its secret key, and the `session` and `customerContextApi` props.
    - The store must be on the winery's registrable domain.
    - The `/customer-auth` exports are deprecated.
