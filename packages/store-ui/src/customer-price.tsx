// The price on a list card, from store-kit's `useCustomerPrice`.
import type { CustomerPriceResult } from '@bonafide/store-kit/react';
import type { ReactNode } from 'react';
import { FailedPrice, LoadingPrice } from './price-status.js';

export interface CustomerPriceClasses {
  /** Around the whole price. Give it a height that fits your tallest one, so a
   * row of cards never moves. */
  root?: string;
  /** "Your price". */
  label?: string;
  amount?: string;
  /** "Retail price $48", beside a customer's own price. Never crossed out. */
  retail?: string;
  /** "The price didn't load." */
  failed?: string;
  retry?: string;
}

export interface CustomerPriceProps {
  /** What `useCustomerPrice` returned for this card. */
  price: Pick<CustomerPriceResult, 'shown' | 'retry'>;
  classes?: CustomerPriceClasses;
  /** Say nothing on the card when its price didn't load: the list has one
   * message above it (`useFailedPrices`). */
  hideFailed?: boolean;
  /** The site's own price, for every visitor and wherever customers have no
   * prices of their own. */
  children?: ReactNode;
}

/** "Your price $40 Retail price $48", "$48", an empty line while it loads, or
 * "The price didn't load." with Try again. Keep it outside a link: it can hold
 * a button. */
export function CustomerPrice({ price, classes = {}, hideFailed, children }: CustomerPriceProps) {
  const { shown, retry } = price;
  return <span className={classes.root}>{contents()}</span>;

  function contents() {
    switch (shown?.kind) {
      case undefined:
        return children;
      case 'loading':
        return (
          <span className={classes.amount}>
            <LoadingPrice />
          </span>
        );
      case 'failed':
        // An empty line, so the card keeps its height.
        if (hideFailed) return <span className={classes.amount}>&nbsp;</span>;
        return (
          <span className={classes.failed}>
            <FailedPrice retryClassName={classes.retry} onRetry={retry} />
          </span>
        );
      case 'retail':
        return <span className={classes.amount}>{shown.price}</span>;
      case 'own':
        return (
          <>
            <span className={classes.label}>Your price</span>{' '}
            <span className={classes.amount}>{shown.price}</span>{' '}
            <span className={classes.retail}>{shown.retailNote}</span>
          </>
        );
    }
  }
}
