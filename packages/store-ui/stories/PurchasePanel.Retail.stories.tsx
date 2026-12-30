// The purchase panel on the retail lens (a public catalog), one story per
// state it can reach. The Storefront API is mocked (purchase-panel-fixtures.ts):
// no network. Flip `tier` to see a state in the pre-assembled panel or in a
// composition of Root + parts, and `look` to restyle the same classes.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { StoryHarness, type StoryHarnessProps } from './purchase-panel-story-harness.js';
import { argTypes, defaultArgs } from './story-args.js';

const meta: Meta<StoryHarnessProps> = {
  title: 'PurchasePanel/Retail lens',
  render: (args) => <StoryHarness {...args} />,
  args: {
    ...defaultArgs,
    scenario: { lens: 'retail', visitor: 'anonymous', availability: 'open' },
  },
  argTypes,
};
export default meta;

type Story = StoryObj<StoryHarnessProps>;

/** `purchasable`: anyone may buy it. */
export const Purchasable: Story = {};

/** `purchasable` for a signed-in club member: member price, struck retail
 * price, savings note and the member badge. */
export const PurchasableMemberPrice: Story = {
  args: { scenario: { lens: 'retail', visitor: 'member', availability: 'open', memberPrice: true } },
};

const OWN_PRICE = { lens: 'retail', visitor: 'customer', availability: 'open' } as const;

/** A customer with a price of their own: retail stands beside it, and nothing is
 * crossed out. */
export const OwnPrice: Story = { args: { scenario: { ...OWN_PRICE, ownPrice: 'plain' } } };

/** The same, with a promotion on it: a line of its own. */
export const OwnPricePromotion: Story = {
  args: { scenario: { ...OWN_PRICE, ownPrice: 'withPromotion' } },
};

/** The size buttons show the customer's own price only. */
export const OwnPriceFormats: Story = {
  args: { scenario: { ...OWN_PRICE, ownPrice: 'withPromotion', formats: 'multi' } },
};

/** While the customer's price loads: no amount, for at most six seconds. */
export const OwnPriceWaiting: Story = {
  args: { scenario: { ...OWN_PRICE, ownPrice: 'plain', priceRead: 'waits' } },
};

/** The price didn't load. The wine can still be added. */
export const OwnPriceFailed: Story = {
  args: { scenario: { ...OWN_PRICE, ownPrice: 'plain', priceRead: 'fails' } },
};

/** `purchasable` with three formats: the format picker, and a caption under
 * the price for the selected one. */
export const PurchasableFormats: Story = {
  args: { scenario: { lens: 'retail', visitor: 'anonymous', availability: 'open', formats: 'multi' } },
};

/** `purchasable` with the club upsell for a non-member (a Root-only option, so
 * the composed tier). */
export const PurchasableClubUpsell: Story = {
  args: {
    tier: 'composed',
    scenario: {
      lens: 'retail',
      visitor: 'anonymous',
      availability: 'open',
      clubUpsell: {
        label: 'CLUB PRICE:',
        price: '$41.60',
        note: 'Cellar Club members save 20% on every bottle.',
        cta: { label: 'JOIN THE CELLAR CLUB →', href: '#club' },
      },
    },
  },
};

/** `in-cart`: the cart note, the stepper and VIEW CART. The status line below
 * reads the same shared cart. */
export const InCart: Story = {
  args: { scenario: { lens: 'retail', visitor: 'anonymous', availability: 'open', inCart: 2 } },
};

/** `unavailable`: the visitor's limit is used up (0 of 6 left), with an
 * alternative wine (offered unchecked: this wine is priced). */
export const Unavailable: Story = {
  args: {
    withAlternative: true,
    scenario: { lens: 'retail', visitor: 'customer', availability: 'limit-reached' },
  },
};

/** `members-only`: the store refuses this wine to a signed-out visitor. SIGN IN
 * goes to the store's sign-in; the waiting list shows because the story sets
 * `waitingListHref`. */
export const MembersOnly: Story = {
  args: { scenario: { lens: 'retail', visitor: 'anonymous', availability: 'denied' } },
};

/** `not-allocated`: the same refusal for a signed-in customer. */
export const NotAllocated: Story = {
  args: { scenario: { lens: 'retail', visitor: 'customer', availability: 'denied' } },
};

/** `restricted`: the site marks the wine gated (`restricted: true`, Root only)
 * and the store gives no purchase permission. Never an enabled buy button. */
export const Restricted: Story = {
  args: {
    tier: 'composed',
    scenario: {
      lens: 'retail',
      visitor: 'anonymous',
      availability: 'none',
      restricted: true,
      publicQuantityLimit: 6,
    },
  },
};

/** `by-request`: the visitor can't buy but can ask to. REQUEST TO PURCHASE
 * needs `requestHref` (Root only, so the composed tier). */
export const ByRequest: Story = {
  args: {
    tier: 'composed',
    scenario: {
      lens: 'retail',
      visitor: 'customer',
      availability: 'by-request',
      requestCap: 2,
      requestHref: '#request',
    },
  },
};

/** `degraded`: nothing refused the purchase, but the store has no price for
 * the product, so no add can be built. The fallback price shows and the
 * button stays disabled. */
export const Degraded: Story = {
  args: { scenario: { lens: 'retail', visitor: 'anonymous', availability: 'open', unpriced: true } },
};
