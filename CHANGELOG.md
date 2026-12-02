# Changelog

`@pretty-good/storefront-kit` and `@pretty-good/winery-ui` share one version
(`docs/releasing.md`). Each entry says what changed and what a site must do to
take it: **must** (it will not compile, or it breaks), **notice** (it behaves
differently with no code change) and **may** (opt-in).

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
