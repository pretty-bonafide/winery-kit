# @bonafide/store-ui

The product-page **purchase panel** for a winery storefront on Bonafide: price,
format and option pickers, add to cart, the quantity stepper once the wine is in
the cart, and the states a wine can be in when the visitor can't simply buy it
(members only, not in their allocation, by request, sold out).

It is built on [`@bonafide/store-kit`](https://www.npmjs.com/package/@bonafide/store-kit),
which does the work: it reads the product and the visitor's prices and
permissions from the store, resolves which state the panel is in, and adds to
the cart. `store-ui` renders that state as React markup. It ships **no CSS**:
every element takes a class name from you, so the panel looks like your site.
(The one inline style: an option or format group with no class of its own gets
`display: contents`, so it adds no box.)

- [Install](#install)
- [Before you start](#before-you-start)
- [A minimal panel](#a-minimal-panel)
- [Ways to build it](#ways-to-build-it)
- [Lenses: `retail` and `allocation`](#lenses-retail-and-allocation)
- [States](#states)
- [Sign-in and `session`](#sign-in-and-session)
- [Event tickets](#event-tickets)
- [Reference](#reference): [`PurchasePanelProps`](#purchasepanelprops), [`classes` slots](#classes-slots), [parts](#parts), [`PurchasePanel.States`](#purchasepanelstates), [`Root` options](#purchasepanelroot-options), [other exports](#other-exports)

## Install

```bash
npm install @bonafide/store-ui @bonafide/store-kit react react-dom
```

| Package | Version | Why |
|---------|---------|-----|
| `@bonafide/store-ui` | `0.15.x` | this package |
| `@bonafide/store-kit` | **the same version** as `store-ui` (`^0.15.0` = `0.15.x`) | peer dependency |
| `react` | `^19.0.0` | peer dependency |

The two packages are released together and always carry the same version.
Upgrade them together.

**Why `store-kit` is a peer, not a dependency.** The cart and the visitor's
sign-in live in `store-kit` as one store per page (`cartStore`,
`customerSessionStore`). The panel adds to that cart; your header count, cart
drawer and checkout button read the same one. If `store-ui` brought its own copy
of `store-kit`, a bundler could load two copies, and the panel would add bottles
to a cart that the rest of your page never sees, and read the visitor's sign-in
twice. Listing it as a peer means your app installs `store-kit` once and both
packages use it. Don't add a second copy (for example, a different version
pinned elsewhere in your tree); check with `npm ls @bonafide/store-kit`.

## Before you start

The panel talks to your store's public Storefront API from the browser. You need:

- **The API's base URL and a publishable key** from your store, passed as
  `storefrontApi: { baseUrl, publishableKey }`. The base URL looks like
  `https://store.example.com/api/public/v1`. The publishable key is safe to ship
  to browsers.
- **Your site's origin allowed for that key.** The API refuses calls from an
  origin the key does not list, including `localhost` on a random port. Develop
  on an origin you have added.
- **The store on a sibling host of your site** (`store.example.com` beside
  `www.example.com`) if visitors sign in. The store keeps the sign-in in its own
  cookies; the browser sends them only between hosts that share a registrable
  domain. Elsewhere (a preview domain, `localhost`) every visitor reads as
  signed out.
- **The product's slug** on the store, for each product page.

Without `storefrontApi` the panel still renders, from the `cartSeed` alone
(`slug`, `title` and `fallbackUnitPriceCents`; without `cartSeed.slug` it can
build no add and shows `degraded`), and the cart falls back to a REST adapter
that calls `/api/cart` routes on your own site. That is useful for layout work
with no store; it is not a production mode.

## A minimal panel

```tsx
import { PurchasePanel } from '@bonafide/store-ui';
import { CartRuntime } from '@bonafide/store-kit/react';

const storefrontApi = {
  baseUrl: 'https://store.example.com/api/public/v1',
  publishableKey: 'pg_pub_…',
};

export function ProductPage() {
  return (
    <>
      {/* Once per page: points the shared cart at the store. */}
      <CartRuntime storefrontApi={storefrontApi} />

      <PurchasePanel
        storefrontApi={storefrontApi}
        slug="estate-cabernet-2022"
        cartSeed={{
          slug: 'estate-cabernet-2022',
          title: '2022 Estate Cabernet Sauvignon',
          imageUrl: '/images/estate-cabernet.jpg',
          fallbackUnitPriceCents: 5200,
        }}
        fallbackPriceLabel="$52"
        classes={{
          root: 'panel',
          band: 'panel-band',
          priceBlock: 'panel-price',
          priceAmount: 'panel-amount',
          controls: 'panel-actions',
          buttonPrimary: 'button',
          buttonOutline: 'button button--outline',
          stepper: 'stepper',
          stepperButton: 'stepper-button',
          stepperValue: 'stepper-value',
          cartNote: 'panel-note',
        }}
      />
    </>
  );
}
```

What happens on the page:

1. The panel renders at once with `fallbackPriceLabel` and a disabled
   ADD TO CART, so the server render and the first paint already look right.
2. In the browser it reads `GET {baseUrl}/products/{slug}`, the page's one
   sign-in read (`GET {baseUrl}/auth/session`), and then the visitor's prices,
   permissions and memberships (`POST {baseUrl}/purchase-context`).
3. It settles into one state (see [States](#states)). ADD TO CART is enabled
   only in `purchasable`, and only once the browser has taken over the markup.
4. After an add, the panel shows the stepper and VIEW CART →, which opens the
   cart drawer. `CartSidebar` from `@bonafide/store-kit/react` is a ready-made,
   themeable drawer; or build your own on `useCartSidebar()`.

The panel is a normal React component, safe to render on the server: requests
start only after it mounts. Every string it shows (prices, notes, button
labels) is pre-formatted by `store-kit`; you never compute a price or decide who
may buy.

## Ways to build it

Both run the same behaviour; they differ in how much of the layout you own.

### 1. `<PurchasePanel classes={…}>`: our layout, your classes

The pre-assembled panel arranges the parts into one band: the price block on the
left and the actions on the right. Every element takes its class from the
`classes` map ([all slots](#classes-slots)); a slot you leave out renders the
element with no class. Several slots fall back to a broader one
(`purchasableBand` → `band`, `buttonAdd` → `buttonPrimary`), so a small map goes
a long way.

Use it when that layout fits your design.

### 2. `PurchasePanel.Root` + parts: your layout

`PurchasePanel.Root` runs the panel (it takes the same options) and renders a
`<section>`. Inside it you place the parts you want, in any structure, with your
own wrappers. Each part reads the panel from context, renders **nothing** when
its datum is absent, and keeps its own click handlers, disabled state and ARIA.
You choose where it goes, its class, and for text parts the element (`as`).

```tsx
import { PurchasePanel } from '@bonafide/store-ui';
import type { StorefrontApiConfig } from '@bonafide/store-kit/storefront-api';

export function CabernetPanel({ storefrontApi }: { storefrontApi: StorefrontApiConfig }) {
  return (
    <PurchasePanel.Root
      storefrontApi={storefrontApi}
      slug="estate-cabernet-2022"
      cartSeed={{
        slug: 'estate-cabernet-2022',
        title: '2022 Estate Cabernet Sauvignon',
        fallbackUnitPriceCents: 5200,
      }}
      fallbackPriceLabel="$52"
      waitingListHref="/waiting-list"
      clubUpsell={{ note: 'Cellar Club members pay $41.60', cta: { label: 'JOIN THE CLUB →', href: '/club' } }}
      className="panel"
    >
      <PurchasePanel.MemberBadge className="eyebrow" />
      <PurchasePanel.FormatSelector
        label="Format"
        classes={{ root: 'formats', card: 'format', cardSelected: 'format is-selected' }}
      />

      <PurchasePanel.States
        purchasable={() => (
          <div className="row">
            <PurchasePanel.Summary classes={{ price: 'price', retailPrice: 'was' }} />
            <PurchasePanel.ClubUpsellNote className="fine-print" />
            <PurchasePanel.ClubUpsellCta className="link" />
            <PurchasePanel.AddToCart className="button" />
          </div>
        )}
        inCart={() => (
          <div className="row">
            <PurchasePanel.CartNote className="note" />
            <PurchasePanel.Stepper classes={{ root: 'stepper', button: 'stepper-button' }} />
            <PurchasePanel.ViewCart className="button" />
          </div>
        )}
        unavailable={() => <PurchasePanel.UnavailableNote className="note" />}
        membersOnly={() => (
          <>
            <PurchasePanel.MembersOnlyNote className="note" />
            <PurchasePanel.SignInCta className="button" />
            <PurchasePanel.WaitingListCta className="link" />
          </>
        )}
        notAllocated={() => (
          <>
            <PurchasePanel.UnavailableNote className="note" />
            <PurchasePanel.WaitingListCta className="link" />
          </>
        )}
        restricted={() => (
          <>
            <PurchasePanel.ScarcityStatus className="eyebrow" />
            <PurchasePanel.ScarcityNote className="note" />
          </>
        )}
        byRequest={() => (
          <>
            <PurchasePanel.Price className="price" />
            <PurchasePanel.ScarcityNote className="note" />
            <PurchasePanel.RequestCta className="button" />
          </>
        )}
        degraded={() => (
          <>
            <PurchasePanel.Price className="price" />
            <PurchasePanel.AddToCart className="button" />
          </>
        )}
      />
    </PurchasePanel.Root>
  );
}
```

`Root` also accepts options the pre-assembled panel does not pass on:
`clubUpsell`, `restricted`, `publicQuantityLimit`, `requestCap`, `requestHref`
and `labels` ([all `Root` options](#purchasepanelroot-options)). So the
`restricted` state, the club-price upsell and the REQUEST TO PURCHASE link are
available only when you compose `Root`.

`Root`'s `<section>` carries `data-purchase-state` (the current state, such as
`in-cart`) and `data-hydrated` (`"true"` once the browser has taken over), for
CSS that depends on either.

### 3. The hook

If the parts don't fit, `usePurchasePanel(options)` from
`@bonafide/store-kit/react` returns the whole panel (the view, the add label and
its disabled state, `submitAddToCart`, `setCartQuantity`, `selectFormat`, …) for
your own markup. Inside a `Root`, `usePurchasePanelContext()` returns the same
thing, so a single custom part can sit among the stock ones. Call the handlers it
gives you; don't add to the cart yourself.

## Lenses: `retail` and `allocation`

`lens` says what kind of store the wine is sold in. It changes which states the
panel can reach.

| `lens` | For | Who can buy |
|--------|-----|-------------|
| `retail` (default) | A public catalog. | Anyone, unless the store says this visitor may not (a cap, a members-only wine, sold out). Prices, permissions and memberships come from the store for whoever is signed in. |
| `allocation` | A members-only store, where each member is allotted wines. | Only a signed-in club member with an allocation of this wine. Any membership status the kit recognizes counts (a member skipping a release or on hold included); the store decides the allocation. A visitor who is not a member sees `members-only`, with a JOIN THE WAITING LIST link (to `waitingListHref`, default `/waiting-list`); a member without an allocation sees `not-allocated`, or `by-request` when the store takes requests. |

Pass the same `lens` to `PurchasePanel.States` as to the panel: there it only
decides which renderers TypeScript requires.

## States

The panel is always in exactly one state. `store-kit` decides it; you render it.

| State | `States` renderer | Lens | When |
|-------|-------------------|------|------|
| `purchasable` | `purchasable` | both | The visitor can buy the selected format. |
| `in-cart` | `inCart` | both | The selected format is already in the cart. Shows the quantity and the stepper. |
| `unavailable` | `unavailable` | retail | Not for sale for a reason that is not the visitor's permission: sold out ("This wine is not currently available for purchase."), or the visitor has used up their limit ("You've reached your allocation limit."). |
| `members-only` | `membersOnly` | both | Retail: the store refuses this wine to a signed-out visitor and there is no request path; shows the members sentence, SIGN IN and (with `waitingListHref`) the waiting list. Allocation: the visitor is not a signed-in club member, or the panel could not read their allocation. |
| `not-allocated` | `notAllocated` | both | A signed-in customer the store refuses this wine (allocation: a member with no allocation of it): "Not in your current allocation", or "You've reached your allocation limit." for a member who has used theirs up. On retail, also JOIN THE WAITING LIST when `waitingListHref` is set. |
| `restricted` | `restricted` | retail | You passed `restricted: true` (Root only) and the store gave no purchase permission: "LIMITED ALLOCATION", never an enabled buy button. |
| `by-request` | `byRequest` | both | The visitor can't buy but can ask to (the store allows a request). Shows "BY REQUEST" and, with `requestHref` (Root only), REQUEST TO PURCHASE. Retail: outranks every dead end above. Allocation: applies to members only (a non-member sees `members-only`). |
| `degraded` | `degraded` | both | Nothing refused the purchase, but the panel could not build an add for it: the product read failed, it has no priced variation, or the store does not sell it as a product here, or it is a gift card or pick-your-own bundle (which need your own form: see `purchase` from `usePurchasePanel` and `planCartAdd` in `@bonafide/store-kit/pdp`). Shows the price with the add button disabled and labelled UNAVAILABLE. |

Until the product read lands, a retail panel reports `purchasable` with
`fallbackPriceLabel` and a disabled button, never `unavailable` (with
`restricted: true`, it reports `restricted`). An allocation
panel reports `members-only` until it knows the visitor is a member.

The copy is written to frame a restricted wine as scarce ("LIMITED ALLOCATION",
"Reserved for select members") rather than to explain membership rules.

## Sign-in and `session`

Leave `session` out. The panel then follows the page's one shared read of the
store's sign-in (`customerSessionStore` in `@bonafide/store-kit/storefront-api`,
or `useCustomerSession()` in `@bonafide/store-kit/react` for your header):

- every panel and every `useCustomerSession()` on the page share one
  `GET /auth/session`;
- until it answers, the buy button waits; a read that fails or takes over six
  seconds counts as signed out (and is logged);
- a signed-out visitor the store refuses sees SIGN IN, which goes to the store's
  sign-in page and comes back to this page. Set `signInHref` to send them
  somewhere else.

To show a signed-in visitor their member price, nothing else is needed: the
purchase-context read carries the store's cookies. To show customers prices of
their own, set `showCustomerPrices: true` in `storefrontApi`, the same value for
every island: the price then waits for the sign-in.

`session` and `customerContextApi` exist only for sites built on 0.7.x that keep
their own session in their own cookie. A site that supplies `session` must give
it from the first render, let it settle once (`pending` → `anonymous` or
`authenticated`), and remount the panel (a React `key`) if the visitor changes.
New sites should not use either.

## Event tickets

`EventTickets` is the ticket panel of an event page: when and where, a quantity
for each ticket type, and one add-to-cart button. It has its own entry, so a site
without events ships none of it. Like the purchase panel, it ships no CSS.

```tsx
import { EventTickets } from '@bonafide/store-ui/events';
import { ticketCartCopy } from '@bonafide/store-kit/events';
import { CartRuntime, CartSidebar } from '@bonafide/store-kit/react';

<CartRuntime storefrontApi={storefrontApi} />
<EventTickets event={page} storefrontApi={storefrontApi} classes={classes} />
<CartSidebar theme={theme} ticketCopy={ticketCartCopy} />
```

- **Before you publish a page,** the store's API must answer `GET /events`, and its
  cart must accept tickets. The two come in separate platform releases. Without
  the first the panel shows closed sales; without the second it offers tickets
  and the cart refuses every one.
- **`event`** is what `eventPageOf` from `@bonafide/store-kit/events` returns at
  build time. Your page draws the title, image and description. The panel draws
  the date and the place, because the winery may change them after the page was
  built. Don't draw them a second time.
- **`ticketCopy`** gives the cart its ticket words. Pass it on every page with a
  cart drawer, not only on event pages. A custom `mapLine` must pass the line's
  `event` on.
- **What it reads.** Price, seats and the sales window come from the store on each
  view, again when the shopper returns to the tab, and again when the cart
  refuses one of the event's tickets. The rows stay on screen meanwhile.
- **Words.** All text comes from `EVENT_COPY` in `@bonafide/store-kit/events`, the
  winery's own ticket names and notes aside. The panel says how many seats are
  left only at 10 or fewer.
- **Keyboard and screen readers.** The plus and minus buttons are labelled with
  the ticket's name and changes are announced. The panel removes no focus
  outline; give `stepperButton`, `button` and `noticeAction` a visible one.
  After "Try again" the keyboard focus moves to the panel itself (`root`).

`classes` slots, all optional:

| Slot | Element |
|------|---------|
| `root` | wrapper around every state |
| `facts`, `factLabel`, `factValue`, `address` | when and where (a `<dl>`), and the street address in it |
| `notice`, `noticeTitle`, `noticeBody`, `noticeAction` | not open yet, sold out, closed, members only, past, or not loaded; `noticeAction` is "Sign in at our store" or "Try again" |
| `tickets`, `heading`, `rows`, `row` | the ticket list |
| `rowText`, `name`, `price`, `detail` | left side of a row; `detail` is "Admits 4 guests" and the winery's note |
| `rowSide`, `stepper`, `stepperButton`, `stepperValue`, `seats` | right side of a row; `seats` is "Only 7 left" or "Sold out" |
| `problem` | "Not enough seats left…", above the button |
| `button` | add to cart |
| `hint`, `shipping` | when online sales close; tickets are not shipped |
| `pricePlaceholder`, `stepperPlaceholder`, `buttonPlaceholder` | blank shapes until the store answers; give each a size so nothing moves |

For your own markup, `useEventTickets({ event, storefrontApi })` returns
`{ view, cartReady, setQuantity, addToCart, retry }`, and `EventTicketsView` draws
a `view` with no requests. The Storybook shows every state.

## Reference

### `PurchasePanelProps`

Props of the pre-assembled `<PurchasePanel>`.

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `cartSeed` | `CartProductSeed` | **required** | What the cart line shows before the store answers: `title` (required), `slug`, `imageUrl` (used when the store product has no image), `fallbackUnitPriceCents` (the price in cents with no store). |
| `storefrontApi` | `{ baseUrl, publishableKey, showCustomerPrices? }` | none | The store's public API. Without it the panel renders from `cartSeed` alone (see [Before you start](#before-you-start)). |
| `slug` | `string` | none | The product's slug on the store; the panel reads `GET /products/{slug}`. |
| `fallbackPriceLabel` | `string` | none | Price shown until (or unless) the store's price arrives, e.g. `"$52"`. |
| `unitNoun` | `string` | `'bottle'` | Noun for quantities: "2 bottles in your cart", the stepper's "Increase bottle". |
| `lens` | `'retail' \| 'allocation'` | `'retail'` | See [Lenses](#lenses-retail-and-allocation). |
| `waitingListHref` | `string` | allocation: `'/waiting-list'`; retail: none | JOIN THE WAITING LIST destination. On retail the link appears only when set. |
| `signInHref` | `string` | the store's sign-in, returning here | SIGN IN destination in `members-only`. |
| `alternativeCandidates` | `{ label, href, slug? }[]` | none | Ranked suggestions for when this wine can't be bought, shown as an outline link (`buttonOutline`). When this wine has a buildable add (it is priced, but refused to this visitor), the first candidate is offered unchecked. Only when this wine has no add (failed read, unpriced, gift card, bundle) does the panel read each `slug` and offer the first that is for sale. Without `storefrontApi`, the first is offered unchecked. |
| `viewCartLabel` | `string` | `'VIEW CART →'` | Label of the in-cart VIEW CART button. |
| `allocationLabel` | `string` | `'ALLOCATION'` | Label beside the allocation counter ("2 OF 6 BOTTLES REMAINING"). |
| `classes` | `PurchasePanelClasses` | `{}` | Class names for each element: [slots](#classes-slots). |
| `session` | `{ status: 'pending' \| 'anonymous' \| 'authenticated' }` | none | 0.7.x sites only. See [Sign-in and `session`](#sign-in-and-session). |
| `customerContextApi` | `{ baseUrl, publishableKey }` | none | 0.7.x sites only: a same-origin proxy for the purchase-context read. |

### `classes` slots

Every value is a class-name string. A slot you omit renders that element with no
class (or, where noted, falls back to another slot).

**Frame**

| Slot | Element |
|------|---------|
| `root` | The panel's `<section>`. |
| `band` | The band holding the price block and the actions, in every state. |
| `purchasableBand` | The band in `purchasable` and `degraded` only. Falls back to `band`. |
| `priceBlock` | The band's left column: price, notes. |
| `controls` | The band's right column: stepper, buttons. |
| `purchasableControls` | `controls` in `purchasable` and `degraded` only. Falls back to `controls`. |

**Price**

| Slot | Element |
|------|---------|
| `priceRow` | The row with the price, unit and struck price. |
| `priceAmount` | The visitor's price. |
| `priceUnit` | "/ bottle" beside the price (single format, in cart, no member price). |
| `priceCaption` | Caption of the selected format, e.g. "BOTTLE · 750 ML" (several formats). |
| `priceLabel` | "YOUR PRICE" eyebrow, shown with a member price or a price of the customer's own. |
| `retailBeside` | "Retail price $48" beside a customer's own price. Never strike it. Default `priceUnit`. |
| `promotionLine` | "Harvest sale: $8 off. You pay $32." under a customer's own price. Default `savingsNote`. |
| `priceFailed`, `priceRetry` | "The price didn't load." and its Try again button. |
| `retailPrice` | Struck-through retail price, shown with a member price. |
| `savingsNote` | "You save $6.50 (12.5%)". |
| `unavailablePrice` | The price in `unavailable` and `not-allocated`. |

**Buttons**

| Slot | Element |
|------|---------|
| `buttonPrimary` | VIEW CART, and ADD TO CART unless `buttonAdd` is set. |
| `buttonAdd` | ADD TO CART. Falls back to `buttonPrimary`. |
| `buttonRequest` | REQUEST TO PURCHASE. Inert here: the button needs `requestHref`, a Root option (see below). |
| `buttonOutline` | Secondary links: SIGN IN, JOIN THE WAITING LIST, the alternative wine. |

**In cart**

| Slot | Element |
|------|---------|
| `cartNote` | "✓ 2 bottles in your cart". |
| `cartNoteIcon` | The check icon in that note. |
| `stepper` | The stepper's wrapper. |
| `stepperButton` | Its − and + buttons. |
| `stepperValue` | The quantity. |
| `stepperDivider` | The two dividers between the buttons and the quantity. |

**Formats** (several sizes of one wine; hidden for a single format)

| Slot | Element |
|------|---------|
| `formats` | The format picker's wrapper. |
| `formatsLabel` | Its "FORMAT" heading. Setting this slot (even to `''`) is what shows the heading. |
| `formatCard` | A format button. |
| `formatCardSelected` | The selected format button (instead of `formatCard`). |
| `formatName` | Format name, e.g. "MAGNUM". |
| `formatVolume` | Volume, e.g. "1.5 L". |
| `formatPrice` | The format's price. |
| `formatRetail` | Its struck retail price, with a member price. |

**Options** (products with options such as Color or Size; they replace formats)

| Slot | Element |
|------|---------|
| `options` | The options' wrapper. |
| `optionsOption` | One option (its heading and values). |
| `optionsLabel` | The option's name as a heading. Setting this slot (even to `''`) is what shows the headings. |
| `optionsGroup` | The values' container. Omitted: the values sit directly in `optionsOption`. |
| `optionValue` | A value button. |
| `optionValueSelected` | The selected value (instead of `optionValue`). |
| `optionValueUnavailable` | A value no variation offers; also disabled. Falls back to `optionValue`. |
| `optionValueName` | The value's label. |

**Members and allocation**

| Slot | Element |
|------|---------|
| `memberBadge` | "SIGNED IN · CELLAR CLUB" for an active member. |
| `entitlementRow` | Row with the allocation counter. |
| `entitlementLabel` | Its label (`allocationLabel`). |
| `entitlementValue` | "2 OF 6 BOTTLES REMAINING". |
| `membersOnlyNote` | "Reserved for select members. Sign in to check your availability." |
| `unavailableNote` | Why the wine can't be bought (`unavailable`, `not-allocated`). |

**Scarcity** (`restricted`, `by-request`, `members-only`)

| Slot | Element |
|------|---------|
| `scarcityRow` | Row with the status and the cap. |
| `scarcityStatus` | "LIMITED ALLOCATION" or "BY REQUEST". |
| `scarcityCap` | "LIMIT 6 PER CUSTOMER". Inert here: it needs `publicQuantityLimit` or `requestCap`, Root options. |
| `scarcityNote` | The state's sentence. |

**Club upsell** (inert here: these need `clubUpsell`, a Root option. On `PurchasePanel.Root`, pass class names to the `PurchasePanel.ClubUpsell*` parts instead.)

| Slot | Element |
|------|---------|
| `clubUpsellRow` | Row with the club label and price. |
| `clubUpsellLabel` | "CLUB PRICE:". |
| `clubUpsellPrice` | "$41.60". |
| `clubUpsellNote` | "Cellar Club members pay $41.60 (save 20%)". |
| `clubUpsellCta` | Link to the club page. |

### Parts

Every part renders inside a `PurchasePanel.Root` (outside one it throws).
"Renders when" is the condition under which the part outputs anything; otherwise
it returns `null`, so you can place parts without wrapping them in conditions.
Text parts take `className` and `as` (the element to render).

| Part | Renders | Renders when | Props |
|------|---------|--------------|-------|
| `PurchasePanel.Root` | `<section>` with the panel's context | always | [`Root` options](#purchasepanelroot-options), `className`, `children` |
| `PurchasePanel.States` | the renderer for the current state | always | [renderers](#purchasepanelstates), `lens` |
| `PurchasePanel.Summary` | price row, caption, savings note, laid out for the price type | always | `classes?: SummaryClasses` (`root`, `caption`, `row`, `label`, `price`, `unit`, `retailPrice`, `savingsNote`, `retailBeside`, `promotionLine`, `priceFailed`, `priceRetry`) |
| `PurchasePanel.Price` | the visitor's price | always | `className`, `as` (`span`) |
| `PurchasePanel.RetailPrice` | struck retail price | a promotion lowered the price | `className`, `as` (`span`) |
| `PurchasePanel.PriceUnit` | "/ bottle" | single format, in cart, no member price | `className`, `as` (`span`) |
| `PurchasePanel.PriceCaption` | "BOTTLE · 750 ML" | several formats or options | `className`, `as` (`p`) |
| `PurchasePanel.RetailBeside` | "Retail price $48", not struck | the customer has a price of their own | `className`, `as` (`span`) |
| `PurchasePanel.PromotionLine` | "Harvest sale: $8 off. You pay $32." | a promotion is on that price | `className`, `as` (`p`) |
| `PurchasePanel.PriceLabel` | "YOUR PRICE" | a member price, or a price of their own, applies | `className`, `as` (`span`), `children` (label) |
| `PurchasePanel.SavingsNote` | "You save $6.50 (12.5%)" | a promotion saved money | `className`, `as` (`p`) |
| `PurchasePanel.MemberBadge` | "SIGNED IN · CELLAR CLUB" | the visitor has an active membership | `className`, `as` (`p`) |
| `PurchasePanel.EntitlementStatus` | "2 OF 6 BOTTLES REMAINING" | the store reports a limit (allocation: `purchasable`, `not-allocated`; retail: `unavailable`) | `className`, `as` (`p`) |
| `PurchasePanel.UnavailableNote` | why it can't be bought | `unavailable`, `not-allocated` | `className`, `as` (`p`) |
| `PurchasePanel.MembersOnlyNote` | the members sentence | `members-only` | `className`, `as` (`p`) |
| `PurchasePanel.CartNote` | "✓ 2 bottles in your cart" | in cart | `className`, `iconClassName`, `icon` (replaces the check; `null` for none) |
| `PurchasePanel.ClubUpsellLabel` | "CLUB PRICE:" | `purchasable`, non-member, `clubUpsell.label` set | `className`, `as` (`span`) |
| `PurchasePanel.ClubUpsellPrice` | "$41.60" | as above, `clubUpsell.price` set | `className`, `as` (`span`) |
| `PurchasePanel.ClubUpsellNote` | teaser sentence | as above, `clubUpsell.note` set | `className`, `as` (`p`) |
| `PurchasePanel.ClubUpsellCta` | link to the club page | as above, `clubUpsell.cta` set | `className`, `children` (label) |
| `PurchasePanel.ScarcityStatus` | "LIMITED ALLOCATION" / "BY REQUEST" | `restricted`, `members-only`, `by-request` | `className`, `as` (`span`) |
| `PurchasePanel.ScarcityCap` | "LIMIT 6 PER CUSTOMER" | the same states, with `publicQuantityLimit` (or `requestCap` for `by-request`) | `className`, `as` (`span`) |
| `PurchasePanel.ScarcityNote` | the state's sentence | `restricted`, `by-request` | `className`, `as` (`p`) |
| `PurchasePanel.RequestCta` | REQUEST TO PURCHASE link | `by-request` with `requestHref` | `className`, `children` (label) |
| `PurchasePanel.FormatSelector` | radio group of formats | more than one format and no options | `label` (heading; omitted: none), `classes?: FormatSelectorClasses` (`root`, `label`, `group`, `card`, `cardSelected`, `name`, `volume`, `price`, `retail`), `renderFormat?({ format, selected, select })` |
| `PurchasePanel.OptionSelector` | one radio group per option | the product has options | `showLabels`, `classes?: OptionSelectorClasses` (`root`, `option`, `label`, `group`, `value`, `valueSelected`, `valueUnavailable`, `name`), `renderValue?({ option, value, select })` |
| `PurchasePanel.Stepper` | − quantity + | in cart | `classes?: StepperClasses` (`root`, `button`, `value`, `divider`) |
| `PurchasePanel.AddToCart` | the add button | always (disabled unless `purchasable`, the product has loaded and the page is hydrated) | `className`, `children` (replaces the label; avoid, see below) |
| `PurchasePanel.ViewCart` | button that opens the cart drawer | always | `className`, `children` (default `'VIEW CART →'`) |
| `PurchasePanel.WaitingListCta` | JOIN THE WAITING LIST link | allocation: `members-only`; retail: `members-only` or `not-allocated`, with `waitingListHref` | `className`, `children` (label) |
| `PurchasePanel.SignInCta` | SIGN IN link | `members-only` for a visitor known to be signed out | `className`, `children` (label), any other `<a>` attribute except `href` |

Behaviour the parts keep:

- **`AddToCart`'s label follows the add:** ADD TO CART, ADDING, ADDED, TRY AGAIN,
  UNAVAILABLE. Change the words with `Root`'s `labels`
  (`{ add, adding, added, retry, unavailable }`), not with `children`, which
  would freeze one label for every step.
- **`Stepper`** won't step above the visitor's limit, and setting the quantity to
  0 removes the line. Its buttons are labelled "Decrease bottle" / "Increase
  bottle" (from `unitNoun`) and the quantity is announced as it changes.
- **`FormatSelector` and `OptionSelector`** are `role="radiogroup"` with
  `role="radio"` buttons. `renderFormat` / `renderValue` replace a button's
  contents, never the button. Picking a value moves the panel to the variation
  that carries it, so price, availability and the cart line follow.
- **`ViewCart`** opens the drawer through the shared cart store
  (`cartStore.openSidebar()`).

### `PurchasePanel.States`

Renders one function for the current state. Each function gets the panel's view
(`PurchasePanelView` from `@bonafide/store-kit/pdp`) and returns React nodes.

```tsx
<PurchasePanel.States lens="allocation" purchasable={…} inCart={…} membersOnly={…} notAllocated={…} byRequest={…} degraded={…} />
```

| Renderer | `lens="retail"` (default) | `lens="allocation"` |
|----------|---------------------------|---------------------|
| `purchasable` | required | required |
| `inCart` | required | required |
| `membersOnly` | required | required |
| `notAllocated` | required | required |
| `byRequest` | required | required |
| `degraded` | required | required |
| `unavailable` | required | not allowed |
| `restricted` | required | not allowed |

Leaving out a renderer the lens can reach is a type error, so a state added to
`store-kit` in a later version fails your build until you design it, instead of
rendering nothing in production. The `lens` prop here only picks the type; at run
time the state comes from the `Root` above, so give both the same lens.

### `PurchasePanel.Root` options

Everything `<PurchasePanel>` takes except `classes`, `viewCartLabel` and
`allocationLabel`, plus `className` and `children`, plus these (all optional):

| Option | Type | Description |
|--------|------|-------------|
| `clubUpsell` | `{ label?, price?, note?, cta?: { label, href } }` | Club marketing shown to non-members in `purchasable`, already formatted (e.g. `price: '$41.60'`). Each `ClubUpsell*` part renders its field. |
| `restricted` | `boolean` | `true` marks the wine as gated: without a purchase permission from the store, the panel shows `restricted` instead of `purchasable`. |
| `publicQuantityLimit` | `number` | Per-customer limit shown as "LIMIT 6 PER CUSTOMER" in `restricted` and `members-only`. |
| `requestCap` | `number` | Request limit shown as "LIMIT 2 REQUESTS PER CUSTOMER" in `by-request`. |
| `requestHref` | `string` | Where REQUEST TO PURCHASE goes in `by-request`. Without it the state shows no button. |
| `labels` | `{ add?, adding?, added?, retry?, unavailable? }` | The add button's words. Defaults: ADD TO CART, ADDING, ADDED, TRY AGAIN, UNAVAILABLE. |

### Other exports

| Export | What |
|--------|------|
| `usePurchasePanelContext()` | The panel inside the nearest `Root`: everything `usePurchasePanel` returns, plus `unitNoun`. For a custom part. |
| `CustomerPrice` | The price on a list card, from store-kit's `useCustomerPrice`: `price`, `classes` (`root`, `label`, `amount`, `retail`, `failed`, `retry`), `hideFailed`, and the site's own price as `children`. The store-kit README has the whole card. |
| `CheckIcon` | The 16 px check `CartNote` uses (`className` prop). |
| Types | `CustomerPriceProps`, `CustomerPriceClasses`, `PurchasePanelProps`, `PurchasePanelClasses`, `PurchasePanelRootProps`, `PurchasePanelContextValue`, `PurchasePanelStatesProps`, `PurchaseStateRenderer`, `RetailStateRenderers`, `AllocationStateRenderers`, `SummaryClasses`, `StepperClasses`, `FormatSelectorClasses`, `FormatCardContext`, `OptionSelectorClasses`, `OptionValueContext`. |

## More

- [`@bonafide/store-kit`](https://www.npmjs.com/package/@bonafide/store-kit):
  the cart, the store's API clients, sign-in, analytics and the hooks this
  package is built on.
- Source, changelog and issues:
  [github.com/pretty-bonafide/winery-kit](https://github.com/pretty-bonafide/winery-kit)
  ([`CHANGELOG.md`](https://github.com/pretty-bonafide/winery-kit/blob/main/CHANGELOG.md)).

## License

See [`LICENSE`](https://github.com/pretty-bonafide/winery-kit/blob/main/LICENSE), also included in the package. It is not an open-source
license: read it before you use the package.
