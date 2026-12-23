// Draws an `EventView`. Every decision and every word is already in it; every
// color, size and space is the site's, through `classes`.
import {
  EVENT_COPY,
  type EventNotice,
  type EventView,
  type TicketRow,
} from '@bonafide/store-kit/events';
import { type CSSProperties, useRef } from 'react';

/** Visual slot map: every key is a className string supplied by the site. */
export interface EventTicketsClasses {
  /** Outer wrapper around every state. */
  root?: string;
  /** When and where, a `<dl>` above the tickets. */
  facts?: string;
  factLabel?: string;
  factValue?: string;
  /** The street address, inside the "Where" value. */
  address?: string;
  /** What stands in the way of buying: not open, closed, members only, sold
   * out, past, or not loaded. */
  notice?: string;
  noticeTitle?: string;
  noticeBody?: string;
  /** "Sign in at our store" (a link) and "Try again" (a button). */
  noticeAction?: string;
  /** The ticket list with its heading. */
  tickets?: string;
  heading?: string;
  rows?: string;
  row?: string;
  /** Left side of a row: name, price, how many it admits, the winery's note. */
  rowText?: string;
  name?: string;
  price?: string;
  detail?: string;
  /** Right side of a row: the stepper and "Only N left" or "Sold out". */
  rowSide?: string;
  stepper?: string;
  stepperButton?: string;
  stepperValue?: string;
  seats?: string;
  /** "Not enough seats left…", above the button. */
  problem?: string;
  button?: string;
  /** "Online sales close…" */
  hint?: string;
  /** "Tickets are not shipped…" */
  shipping?: string;
  /** Blank shapes held in place of the price, the stepper and the button until
   * the read answers. Give each a size, so nothing moves when it does. */
  pricePlaceholder?: string;
  stepperPlaceholder?: string;
  buttonPlaceholder?: string;
}

export interface EventTicketsViewProps {
  view: EventView;
  classes?: EventTicketsClasses;
  /** Holds the add button back while the page has no cart. */
  addDisabled?: boolean;
  onQuantityChange: (ticketClassId: string, quantity: number) => void;
  onAdd: () => void;
  onRetry: () => void;
}

const SCREEN_READER_ONLY: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  border: 0,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
};

export function EventTicketsView({
  view,
  classes = {},
  addDisabled = false,
  onQuantityChange,
  onAdd,
  onRetry,
}: EventTicketsViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const { when, where, rows, pending, notice, button, problem, hint, shipping } = view;

  // "Try again" goes away as it is pressed: keep a keyboard shopper's place.
  const retry = () => {
    root.current?.focus();
    onRetry();
  };

  return (
    <div ref={root} className={classes.root} aria-busy={pending} tabIndex={-1}>
      <dl className={classes.facts}>
        <dt className={classes.factLabel}>{EVENT_COPY.when}</dt>
        <dd className={classes.factValue}>{when}</dd>
        <dt className={classes.factLabel}>{EVENT_COPY.where}</dt>
        <dd className={classes.factValue}>
          {where.name}
          {where.address ? <div className={classes.address}>{where.address}</div> : null}
        </dd>
      </dl>
      {notice ? <Notice notice={notice} classes={classes} onRetry={retry} /> : null}
      {rows ? (
        <section className={classes.tickets} aria-label={EVENT_COPY.tickets}>
          <h2 className={classes.heading}>{EVENT_COPY.tickets}</h2>
          <ul className={classes.rows}>
            {rows.map((row) => (
              <Row
                key={row.id}
                row={row}
                pending={pending}
                classes={classes}
                onQuantityChange={(quantity) => onQuantityChange(row.id, quantity)}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {pending ? <span style={SCREEN_READER_ONLY}>{EVENT_COPY.loading}</span> : null}
      {problem ? (
        <p className={classes.problem} role="alert">
          {problem}
        </p>
      ) : null}
      {pending ? <span className={classes.buttonPlaceholder} aria-hidden="true" /> : null}
      {button ? (
        <button
          type="button"
          className={classes.button}
          disabled={addDisabled || !button.enabled}
          onClick={onAdd}
        >
          {button.label}
        </button>
      ) : null}
      {hint ? <p className={classes.hint}>{hint}</p> : null}
      {shipping ? <p className={classes.shipping}>{shipping}</p> : null}
    </div>
  );
}

function Row({
  row,
  pending,
  classes,
  onQuantityChange,
}: {
  row: TicketRow;
  pending: boolean;
  classes: EventTicketsClasses;
  onQuantityChange: (quantity: number) => void;
}) {
  return (
    <li className={classes.row}>
      <div className={classes.rowText}>
        <strong className={classes.name}>{row.name}</strong>
        {row.price ? <span className={classes.price}>{row.price}</span> : null}
        {pending ? <span className={classes.pricePlaceholder} aria-hidden="true" /> : null}
        {row.admits ? <span className={classes.detail}>{row.admits}</span> : null}
        {row.note ? <span className={classes.detail}>{row.note}</span> : null}
      </div>
      <div className={classes.rowSide}>
        {pending ? <span className={classes.stepperPlaceholder} aria-hidden="true" /> : null}
        {row.stepper ? (
          <Stepper
            name={row.name}
            stepper={row.stepper}
            classes={classes}
            onQuantityChange={onQuantityChange}
          />
        ) : null}
        {row.seats ? <span className={classes.seats}>{row.seats}</span> : null}
      </div>
    </li>
  );
}

function Stepper({
  name,
  stepper: { quantity, canAdd, canRemove, addLabel, removeLabel },
  classes,
  onQuantityChange,
}: {
  name: string;
  stepper: NonNullable<TicketRow['stepper']>;
  classes: EventTicketsClasses;
  onQuantityChange: (quantity: number) => void;
}) {
  return (
    <div className={classes.stepper}>
      <button
        type="button"
        className={classes.stepperButton}
        aria-label={removeLabel}
        disabled={!canRemove}
        onClick={() => onQuantityChange(quantity - 1)}
      >
        −
      </button>
      <output className={classes.stepperValue} aria-label={name} aria-live="polite">
        {quantity}
      </output>
      <button
        type="button"
        className={classes.stepperButton}
        aria-label={addLabel}
        disabled={!canAdd}
        onClick={() => onQuantityChange(quantity + 1)}
      >
        +
      </button>
    </div>
  );
}

function Notice({
  notice: { title, body, action },
  classes,
  onRetry,
}: {
  notice: EventNotice;
  classes: EventTicketsClasses;
  onRetry: () => void;
}) {
  return (
    <div className={classes.notice} role="status">
      <p>
        <strong className={classes.noticeTitle}>{title}</strong>
      </p>
      {body ? <p className={classes.noticeBody}>{body}</p> : null}
      {action?.kind === 'link' ? (
        <p>
          <a className={classes.noticeAction} href={action.href}>
            {action.label}
          </a>
        </p>
      ) : null}
      {action?.kind === 'retry' ? (
        <p>
          <button type="button" className={classes.noticeAction} onClick={onRetry}>
            {action.label}
          </button>
        </p>
      ) : null}
    </div>
  );
}
