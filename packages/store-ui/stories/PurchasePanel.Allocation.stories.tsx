// The purchase panel on the allocation lens (a members-only store), one story
// per state it can reach. The Storefront API is mocked
// (purchase-panel-fixtures.ts): no network.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { StoryHarness, type StoryHarnessProps } from './purchase-panel-story-harness.js';
import { argTypes, defaultArgs } from './story-args.js';

const meta: Meta<StoryHarnessProps> = {
  title: 'PurchasePanel/Allocation lens',
  render: (args) => <StoryHarness {...args} />,
  args: {
    ...defaultArgs,
    scenario: { lens: 'allocation', visitor: 'member', availability: 'allocated' },
  },
  argTypes,
};
export default meta;

type Story = StoryObj<StoryHarnessProps>;

/** `members-only`: a signed-out visitor. SIGN IN and the waiting list. */
export const MembersOnly: Story = {
  args: { scenario: { lens: 'allocation', visitor: 'anonymous', availability: 'allocated' } },
};

/** `purchasable`: a member with an allocation of this wine (4 of 6 left). */
export const Purchasable: Story = {};

/** `purchasable` at the member's price. */
export const PurchasableMemberPrice: Story = {
  args: {
    scenario: { lens: 'allocation', visitor: 'member', availability: 'allocated', memberPrice: true },
  },
};

/** `in-cart`: the stepper stops at the allocation. */
export const InCart: Story = {
  args: { scenario: { lens: 'allocation', visitor: 'member', availability: 'allocated', inCart: 2 } },
};

/** `not-allocated`: a member with no allocation of this wine. */
export const NotAllocated: Story = {
  args: { scenario: { lens: 'allocation', visitor: 'member', availability: 'denied' } },
};

/** `by-request`: a member who can ask for this wine (REQUEST TO PURCHASE needs
 * `requestHref`, Root only). */
export const ByRequest: Story = {
  args: {
    tier: 'composed',
    scenario: {
      lens: 'allocation',
      visitor: 'member',
      availability: 'by-request',
      requestCap: 2,
      requestHref: '#request',
    },
  },
};

/** `degraded`: an allocated member, but the store has no price for the
 * product, so no add can be built. */
export const Degraded: Story = {
  args: {
    scenario: { lens: 'allocation', visitor: 'member', availability: 'allocated', unpriced: true },
  },
};
