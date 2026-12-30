// A list of wines for a signed-in customer: `useCustomerPrice` for what each
// card shows, `CustomerPrice` to draw it. All cards share one mocked request.
import {
  type CustomerPriceResult,
  useCustomerPrice,
  useFailedPrices,
  usePurchaseAction,
} from '@bonafide/store-kit/react';
import type { StorefrontApiConfig } from '@bonafide/store-kit/storefront-api';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { CustomerPrice } from '../src/index.js';
import { EXAMPLE_STYLES, type ExampleLook } from './example-looks.js';
import { LIST_WINES, type ListWine, SAME_PRICE_WINE, type StoryScenario } from './purchase-panel-fixtures.js';
import { useStoryStore } from './purchase-panel-story-harness.js';
import { argTypes, defaultArgs } from './story-args.js';

interface ListProps {
  scenario: StoryScenario;
  look: ExampleLook;
  latencyMs: number;
  /** Where a list says that prices didn't load: on each card, or once above it. */
  message: 'cards' | 'list';
  wines: ListWine[];
}

const PRICE_CLASSES = {
  root: 'sx-card-price',
  label: 'sx-eyebrow',
  amount: 'sx-card-amount',
  retail: 'sx-muted',
  failed: 'sx-note',
  retry: 'sx-retry',
};

function WineList({ scenario, look, latencyMs, message, wines }: ListProps) {
  const storefrontApi = useStoryStore(scenario, latencyMs);
  return (
    <div className={`sx-stage sx-look-${look}`}>
      <style>{EXAMPLE_STYLES}</style>
      {storefrontApi && (
        <>
          {message === 'list' && <ListMessage storefrontApi={storefrontApi} />}
          <ul className="sx-list">
            {wines.map((wine) => (
              <Card
                key={`${storefrontApi.baseUrl}#${wine.slug}`}
                wine={wine}
                storefrontApi={storefrontApi}
                hideFailed={message === 'list'}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** One message for the whole list, in place of one on each card. */
function ListMessage({ storefrontApi }: { storefrontApi: StorefrontApiConfig }) {
  const { somePricesFailed, retry } = useFailedPrices(storefrontApi);
  return (
    <div role="status">
      {somePricesFailed && (
        <p className="sx-list-message">
          Prices didn't load.{' '}
          <button type="button" className="sx-retry" onClick={retry}>
            Try again
          </button>{' '}
          to see what each item costs.
        </p>
      )}
    </div>
  );
}

interface CardProps {
  wine: ListWine;
  storefrontApi: StorefrontApiConfig;
  hideFailed: boolean;
}

function Card({ wine, storefrontApi, hideFailed }: CardProps) {
  const ids = wine.sizes.map((size) => `${storefrontApi.baseUrl.split('/').pop()}:${size.id}`);
  const price: CustomerPriceResult = useCustomerPrice({ storefrontApi, variationIds: ids });
  const [first] = wine.sizes;
  const action = usePurchaseAction({
    input: {
      productId: wine.slug,
      purchaseOptionId: ids[0],
      variantId: ids[0],
      quantity: 1,
      display: { title: wine.title, unitPrice: first.retail },
    },
    customerPrice: price,
  });
  return (
    <li className="sx-card" ref={action.viewRef}>
      <div className="sx-card-art" />
      <h3 className="sx-card-name">{wine.title}</h3>
      <CustomerPrice price={price} classes={PRICE_CLASSES} hideFailed={hideFailed}>
        <span className="sx-card-amount">
          {wine.sizes.length > 1 && 'from '}${first.retail / 100}
        </span>
      </CustomerPrice>
      <button {...action.getButtonProps({ className: 'sx-button' })}>{action.label}</button>
    </li>
  );
}

const CUSTOMER: StoryScenario = {
  lens: 'retail',
  visitor: 'customer',
  availability: 'open',
  ownPrice: 'plain',
};

const meta: Meta<ListProps> = {
  title: 'CustomerPrice/List cards',
  render: (args) => <WineList {...args} />,
  args: {
    look: defaultArgs.look,
    latencyMs: defaultArgs.latencyMs,
    message: 'cards',
    wines: LIST_WINES,
    scenario: CUSTOMER,
  },
  argTypes: {
    look: argTypes.look,
    latencyMs: argTypes.latencyMs,
    message: { control: 'inline-radio', options: ['cards', 'list'] },
    wines: { control: false },
  },
};
export default meta;

type Story = StoryObj<ListProps>;

/** Two wines with a price of the customer's own, retail beside it, and two
 * without. The Reserve comes in two sizes: both amounts are "from" amounts. */
export const OwnPrices: Story = {};

/** One own price for a bottle and a magnum, whose retail prices differ: only
 * retail is a "from" amount. */
export const SamePriceForSizes: Story = { args: { wines: [SAME_PRICE_WINE] } };

/** A visitor: the site's own prices, and nothing is asked. */
export const Visitor: Story = {
  args: { scenario: { lens: 'retail', visitor: 'anonymous', availability: 'open' } },
};

/** The prices are on their way: no amount yet, and the cards keep their height. */
export const Waiting: Story = { args: { scenario: { ...CUSTOMER, priceRead: 'waits' } } };

/** The prices didn't load: each card says so. One press asks again for all. */
export const FailedOnCards: Story = { args: { scenario: { ...CUSTOMER, priceRead: 'fails' } } };

/** The same with one message above the list. The cards then show nothing. */
export const FailedAboveList: Story = {
  args: { message: 'list', scenario: { ...CUSTOMER, priceRead: 'fails' } },
};
