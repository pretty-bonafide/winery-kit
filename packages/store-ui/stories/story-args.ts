// Shared Storybook args for the purchase panel stories.
import type { ArgTypes } from '@storybook/react-vite';
import { EXAMPLE_LOOKS } from './example-looks.js';
import type { StoryHarnessProps } from './purchase-panel-story-harness.js';

export const defaultArgs: Omit<StoryHarnessProps, 'scenario'> = {
  tier: 'assembled',
  look: 'cellar',
  latencyMs: 300,
  withAlternative: false,
};

export const argTypes: Partial<ArgTypes<StoryHarnessProps>> = {
  tier: {
    control: 'inline-radio',
    options: ['assembled', 'composed'],
    description:
      '`assembled`: `<PurchasePanel classes>`. `composed`: `PurchasePanel.Root` + parts + `PurchasePanel.States`, which also takes the Root-only options (`restricted`, `requestHref`, `clubUpsell`, …).',
  },
  look: { control: 'inline-radio', options: [...EXAMPLE_LOOKS] },
  latencyMs: {
    control: { type: 'number', min: 0, step: 100 },
    description: 'Delay of each mock API answer.',
  },
  withAlternative: {
    control: 'boolean',
    description: 'Offer a recovery link when the wine cannot be bought.',
  },
  scenario: { control: false },
};
