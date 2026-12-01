// Type-level: `tsc -p tsconfig.json` (the package's `test` script) checks this
// file, so an `@ts-expect-error` that no longer finds an error fails the run.
import { describe, expect, it } from 'vitest';
import type {
  PurchasePanelStatesProps,
  PurchaseStateRenderer,
  RetailStateRenderers,
} from './purchase-panel-states.js';

const render: PurchaseStateRenderer = () => null;

const everyRetailState: RetailStateRenderers = {
  purchasable: render,
  inCart: render,
  unavailable: render,
  membersOnly: render,
  notAllocated: render,
  restricted: render,
  byRequest: render,
  degraded: render,
};

describe('PurchasePanel.States: every state the retail lens can reach needs a renderer', () => {
  it('a retail States with every renderer compiles', () => {
    const props: PurchasePanelStatesProps = everyRetailState;
    const withLens: PurchasePanelStatesProps = { lens: 'retail', ...everyRetailState };

    expect(Object.keys(props)).toHaveLength(8);
    expect(withLens.lens).toBe('retail');
  });

  it('a retail States without membersOnly does not compile', () => {
    const { membersOnly, ...withoutMembersOnly } = everyRetailState;

    // @ts-expect-error `membersOnly` is reachable on the retail lens, so it is required.
    const props: PurchasePanelStatesProps = withoutMembersOnly;
    // @ts-expect-error The same with the lens named.
    const withLens: PurchasePanelStatesProps = { lens: 'retail', ...withoutMembersOnly };

    expect(membersOnly).toBe(render);
    expect(props).not.toHaveProperty('membersOnly');
    expect(withLens).not.toHaveProperty('membersOnly');
  });

  it('a retail States without notAllocated does not compile', () => {
    const { notAllocated, ...withoutNotAllocated } = everyRetailState;

    // @ts-expect-error `notAllocated` is reachable on the retail lens, so it is required.
    const props: PurchasePanelStatesProps = withoutNotAllocated;
    // @ts-expect-error The same with the lens named.
    const withLens: PurchasePanelStatesProps = { lens: 'retail', ...withoutNotAllocated };

    expect(notAllocated).toBe(render);
    expect(props).not.toHaveProperty('notAllocated');
    expect(withLens).not.toHaveProperty('notAllocated');
  });
});
