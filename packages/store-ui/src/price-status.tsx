// A price that isn't known, the same beside the wine and on a list card.
// Internal: `PurchasePanel.Price` and `CustomerPrice` render these.
import { PRICE_FAILED_NOTE, PRICE_RETRY_LABEL } from '@bonafide/store-kit/pdp';
import type { CSSProperties } from 'react';

/** An empty line for the eye, so nothing moves when the price comes. */
export function LoadingPrice() {
  return (
    <>
      <span style={UNSEEN_STYLE}>Loading price</span>&nbsp;
    </>
  );
}

/** The sentence, and Try again where `onRetry` is given. */
export function FailedPrice({
  retryClassName,
  onRetry,
}: {
  retryClassName?: string;
  onRetry?: () => void;
}) {
  if (!onRetry) return PRICE_FAILED_NOTE;
  return (
    <>
      {PRICE_FAILED_NOTE}{' '}
      <button
        type="button"
        className={retryClassName}
        style={retryClassName === undefined ? RETRY_STYLE : undefined}
        onClick={onRetry}
      >
        {PRICE_RETRY_LABEL}
      </button>
    </>
  );
}

// The package ships no stylesheet: a site that styles neither still gets a line
// of text with a link, and an empty line for the eye.
const RETRY_STYLE: CSSProperties = {
  font: 'inherit',
  color: 'inherit',
  background: 'none',
  border: 0,
  padding: 0,
  textDecoration: 'underline',
  cursor: 'pointer',
};
const UNSEEN_STYLE: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
};
