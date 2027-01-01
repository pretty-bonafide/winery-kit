import { useEffect, useId, useMemo, useRef } from 'react';
import type { CSSProperties } from 'react';
import { bundleIncludesCaption } from '../cart/bundle-caption.js';
import type {
  CartCurrency,
  CartErrorPayload,
  CartLine,
  CartLineComponent,
  CartLineGiftCard,
  CartLineView,
  CartPromotionView,
  CartQuoteTotals,
  CartTicketCopy,
  SavedCart,
} from '../cart/cart-types.js';
import { CHANGE_NOT_SAVED, toCartErrorPayload } from '../cart/cart-types.js';
import { formatUsdCents } from '../money.js';
import { useCartSidebar } from './use-cart-sidebar.js';
import { useSavedCart } from './use-saved-cart.js';

/**
 * Visual treatment for the cart sidebar, supplied by the host site. The
 * component is Tailwind-agnostic: it sets these values as `--pgc-*` CSS custom
 * properties on its root and styles itself from them, so each site maps its own
 * design tokens (which use disjoint class vocabularies) into one shared shell.
 */
export interface CartSidebarTheme {
  colors: {
    /** Sheet + card background. */
    surface: string;
    /** Image well background. */
    surfaceWarm: string;
    /** 1px hairline rules and borders. */
    border: string;
    textPrimary: string;
    textSecondary: string;
    /** Mid grey — eyebrow, savings, wishlist counts, format badge. */
    textMuted: string;
    /** Faint grey — "Line total" label, struck list price, empty totals. */
    textFaint: string;
    /** Primary button background. */
    accent: string;
    /** Primary button label. */
    accentText: string;
    /** Heart / by-request / discount accent (e.g. burgundy). */
    wishlist: string;
    /** ~20% tint of `wishlist` — heart cell + tag backgrounds. */
    wishlistTint: string;
    /** Neutral stock-badge background (e.g. black at ~8%). */
    badgeNeutralBg: string;
  };
  fonts: {
    /** Display role — prices, totals, sheet title. */
    display: string;
    /** Body role — names, labels, controls. */
    body: string;
  };
  /** Corner radius in px. Default 0. */
  radius?: number;
  /** Render the per-line image well. Default true (set false for image-less sites). */
  showLineImages?: boolean;
}

/** Props for the connected `CartSidebar` (drives itself from the cart store). */
export interface CartSidebarProps {
  theme: CartSidebarTheme;
  /** Small eyebrow above the title, e.g. the winery name. */
  brandEyebrow?: string;
  title?: string;
  emptyMessage?: string;
  browseHref?: string;
  browseLabel?: string;
  /** The line about items in the signed-in customer's own cart on the store.
   * Defaults to `You have 2 items saved in a separate cart.` */
  savedCartMessage?: (itemCount: number) => string;
  /** The link beside that line. Default `View saved cart`. */
  savedCartLabel?: string;
  /** Cart-level (order) promotions — a threshold nudge while unmet and a savings
   * line once applied. Empty/omitted renders nothing. When omitted, the
   * connected sidebar uses promotions normalized onto `cart.promotions`. When
   * given, even empty, the footer is added up from the lines and these
   * `savings`, not taken from the checkout quote. */
  promotions?: CartPromotionView[];
  /** The caption beneath a bundle line naming what one bundle holds. Defaults
   * to `Includes: 2024 Roussanne × 3 · 2024 Garnacha × 3` (`bundleIncludesCaption`). */
  includesCaption?: (components: readonly CartLineComponent[]) => string;
  /** The caption beneath a gift-card line naming who it is for. Defaults to
   * `For jo@example.com` (`giftCardRecipientCaption`); not shown without a
   * recipient. */
  recipientCaption?: (giftCard: CartLineGiftCard) => string;
  /** The words for event tickets. A site that sells them passes
   * `ticketCartCopy` from `@bonafide/store-kit/events`; without it a ticket line
   * has no caption and a refused one shows the platform's message. */
  ticketCopy?: CartTicketCopy;
  /** On a line whose price didn't load. Defaults to `The price didn't load.` */
  priceFailedMessage?: string;
  /** When the cart itself didn't load. Defaults to `Your cart didn't load.` */
  cartFailedMessage?: string;
  /** The button beside either message. Defaults to `Try again`. */
  retryLabel?: string;
  /** Map a raw cart line into the presentation view-model. Defaults to a plain
   * purchase line (no wishlist / discount / stock) that carries the bundle's
   * `components`; a custom mapper sets `components` itself to caption a bundle,
   * and `event` to caption a ticket. */
  mapLine?: (line: CartLine, currency: CartCurrency) => CartLineView;
  /** Optional: tapping the wishlist heart on an at-limit / wishlist-only line.
   * Wired once the wishlist data pipeline exists; no-op when omitted. */
  onWishlistAdd?: (view: CartLineView) => void;
}

/** Props for the pure, presentational `CartSidebarView` — all data and handlers
 * are passed in, so it renders identically in the app and in Storybook/tests. */
export interface CartSidebarViewProps {
  theme: CartSidebarTheme;
  /** Whether the sheet is shown. Default true. */
  open?: boolean;
  brandEyebrow?: string;
  title?: string;
  emptyMessage?: string;
  browseHref?: string;
  browseLabel?: string;
  /** Items in the customer's own cart on the store; nothing shows without it. */
  savedCart?: SavedCart | null;
  /** See `CartSidebarProps.savedCartMessage`. */
  savedCartMessage?: (itemCount: number) => string;
  /** See `CartSidebarProps.savedCartLabel`. */
  savedCartLabel?: string;
  loading?: boolean;
  /** The cart didn't load, so nothing is known of what is in it. */
  failed?: boolean;
  /** The amounts aren't known: the cart couldn't be read after a change. */
  subtotalFailed?: boolean;
  /** See `CartSidebarProps.priceFailedMessage`. */
  priceFailedMessage?: string;
  /** See `CartSidebarProps.cartFailedMessage`. */
  cartFailedMessage?: string;
  /** See `CartSidebarProps.retryLabel`. */
  retryLabel?: string;
  /** Reads the cart again, after it or a line's price didn't load. */
  onRetry?: () => void;
  mutating?: boolean;
  /** Turns the lines' controls off. */
  linesDisabled?: boolean;
  errorMessage?: string | null;
  lines: CartLineView[];
  /** Cart-level promotions (see `CartSidebarProps.promotions`). */
  promotions?: CartPromotionView[];
  /** The checkout quote's amounts. The footer shows these; without them it adds
   * up the lines and takes off each promotion's `savings`. */
  quote?: CartQuoteTotals;
  /** See `CartSidebarProps.includesCaption`. */
  includesCaption?: (components: readonly CartLineComponent[]) => string;
  /** See `CartSidebarProps.recipientCaption`. */
  recipientCaption?: (giftCard: CartLineGiftCard) => string;
  /** See `CartSidebarProps.ticketCopy`. */
  ticketCopy?: CartTicketCopy;
  onClose: () => void;
  onRemove: (id: string) => void;
  onUpdateQuantity: (id: string, quantity: number) => void;
  onCheckout: () => void;
  onWishlistAdd?: (view: CartLineView) => void;
}

function defaultMapLine(line: CartLine): CartLineView {
  return {
    id: line.id,
    productId: line.productId,
    title: line.title,
    imageUrl: line.imageUrl,
    unitPrice: line.unitPrice,
    purchaseQty: line.quantity,
    mode: 'purchase',
    components: line.components,
    ...(line.giftCard ? { giftCard: line.giftCard } : {}),
    ...(line.event ? { event: line.event } : {}),
    ...(line.quantityFixed ? { quantityFixed: true } : {}),
  };
}

/** The default caption beneath a gift-card line: who the card is sent to. */
export function giftCardRecipientCaption(giftCard: CartLineGiftCard): string {
  return giftCard.recipientEmail ? `For ${giftCard.recipientEmail}` : '';
}

/** The default line about items in the customer's own cart on the store. */
function savedCartText(itemCount: number): string {
  return `You have ${itemCount} ${itemCount === 1 ? 'item' : 'items'} saved in a separate cart.`;
}

/** What the cart says about an error: the site's words for a refused ticket, the
 * platform's message for anything else. */
function errorText(error: CartErrorPayload, ticketCopy: CartTicketCopy | undefined): string {
  const { refusal } = error;
  return ticketCopy && refusal && 'itemIds' in refusal
    ? ticketCopy.refusal(refusal.reason)
    : error.message;
}

function themeToVars(theme: CartSidebarTheme): CSSProperties {
  const c = theme.colors;
  return {
    '--pgc-surface': c.surface,
    '--pgc-surface-warm': c.surfaceWarm,
    '--pgc-border': c.border,
    '--pgc-text-primary': c.textPrimary,
    '--pgc-text-secondary': c.textSecondary,
    '--pgc-text-muted': c.textMuted,
    '--pgc-text-faint': c.textFaint,
    '--pgc-accent': c.accent,
    '--pgc-accent-text': c.accentText,
    '--pgc-wishlist': c.wishlist,
    '--pgc-wishlist-tint': c.wishlistTint,
    '--pgc-badge-neutral-bg': c.badgeNeutralBg,
    '--pgc-font-display': theme.fonts.display,
    '--pgc-font-body': theme.fonts.body,
    '--pgc-radius': `${theme.radius ?? 0}px`,
  } as CSSProperties;
}

function bottlesLabel(count: number) {
  return `${count} ${count === 1 ? 'bottle' : 'bottles'}`;
}

const ICON = { display: 'block', flexShrink: 0 } as const;

function MinusIcon({ size = 18 }: { size?: number }) {
  return (
    <svg style={ICON} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function PlusIcon({ size = 18 }: { size?: number }) {
  return (
    <svg style={ICON} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function HeartIcon({ size = 18 }: { size?: number }) {
  return (
    <svg style={ICON} width={size} height={size} viewBox="0 0 24 24" fill="currentColor"
      aria-hidden="true">
      <path d="M12 21s-7.5-4.6-10-9.2C.6 9.1 1.5 5.7 4.6 4.7 6.8 4 9 4.9 12 8c3-3.1 5.2-4 7.4-3.3 3.1 1 4 4.4 2.6 7.1C19.5 16.4 12 21 12 21z" />
    </svg>
  );
}

function XIcon({ size = 18 }: { size?: number }) {
  return (
    <svg style={ICON} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </svg>
  );
}

function CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <svg style={ICON} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

const STYLES = `
.pgc-scrim{position:fixed;inset:0;z-index:80;background:rgba(0,0,0,.45);}
.pgc-root{position:fixed;top:0;right:0;z-index:81;display:flex;flex-direction:column;height:100dvh;width:100%;max-width:480px;background:var(--pgc-surface);color:var(--pgc-text-primary);font-family:var(--pgc-font-body);box-shadow:0 10px 40px rgba(0,0,0,.25);}
.pgc-root *{box-sizing:border-box;}
.pgc-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:20px 24px;border-bottom:1px solid var(--pgc-border);}
.pgc-eyebrow{margin:0;font-size:10px;font-weight:600;letter-spacing:3px;text-transform:uppercase;color:var(--pgc-text-muted);}
.pgc-title{margin:4px 0 0;font-family:var(--pgc-font-display);font-size:30px;line-height:1;font-weight:400;color:var(--pgc-text-primary);}
.pgc-close{display:flex;align-items:center;justify-content:center;width:36px;height:36px;border:1px solid var(--pgc-border);border-radius:var(--pgc-radius);background:var(--pgc-surface);color:var(--pgc-text-primary);cursor:pointer;transition:background .15s,color .15s;}
.pgc-close:hover{background:var(--pgc-accent);color:var(--pgc-accent-text);}
.pgc-body{flex:1;min-height:0;overflow-y:auto;padding:0 24px;}
.pgc-note{padding:32px 0;font-size:14px;color:var(--pgc-text-muted);}
.pgc-empty{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:16px;height:100%;}
.pgc-empty-title{margin:0;font-family:var(--pgc-font-display);font-size:30px;color:var(--pgc-text-primary);}
.pgc-empty-link{font-size:12px;font-weight:600;letter-spacing:3px;text-transform:uppercase;color:var(--pgc-wishlist);text-decoration:none;cursor:pointer;}
.pgc-saved{display:flex;flex-wrap:wrap;gap:4px 12px;margin:0;font-size:12.5px;line-height:1.4;color:var(--pgc-text-muted);}
.pgc-lines + .pgc-saved{padding:20px 0;}
.pgc-empty .pgc-empty-link{order:1;}
.pgc-status{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;}
.pgc-saved-link{color:var(--pgc-text-primary);text-decoration:underline;text-underline-offset:3px;}
.pgc-lines{list-style:none;margin:0;padding:0;}
.pgc-item{display:flex;gap:16px;padding:20px 0;border-bottom:1px solid var(--pgc-border);}
.pgc-img{position:relative;flex:0 0 auto;width:72px;height:104px;background:var(--pgc-surface-warm);display:flex;align-items:center;justify-content:center;overflow:hidden;}
.pgc-img img{width:100%;height:100%;object-fit:contain;}
.pgc-img-heart{position:absolute;top:6px;left:6px;display:flex;padding:5px;background:var(--pgc-wishlist-tint);color:var(--pgc-wishlist);}
.pgc-main{display:flex;flex-direction:column;gap:10px;min-width:0;flex:1;}
.pgc-name-row{display:flex;align-items:center;gap:8px;}
.pgc-name{font-size:15px;font-weight:500;color:var(--pgc-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.pgc-format{flex:0 0 auto;padding:3px 6px;border:1px solid var(--pgc-border);font-size:9px;letter-spacing:1.5px;text-transform:uppercase;color:var(--pgc-text-muted);}
.pgc-remove{margin-left:auto;flex:0 0 auto;background:none;border:0;padding:0;font-size:10px;font-weight:500;letter-spacing:2px;text-transform:uppercase;color:var(--pgc-text-muted);cursor:pointer;transition:color .15s;}
.pgc-remove:hover{color:var(--pgc-text-primary);}
.pgc-remove:disabled{opacity:.4;cursor:default;}
.pgc-price-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
.pgc-price{font-family:var(--pgc-font-display);font-size:20px;color:var(--pgc-text-primary);}
.pgc-price-waiting::before{content:'\\00a0';}
.pgc-price-failed{margin:0;font-size:14px;line-height:1.4;color:var(--pgc-text-secondary);}
.pgc-retry{padding:0;border:0;background:none;font:inherit;color:var(--pgc-text-primary);text-decoration:underline;text-underline-offset:3px;cursor:pointer;}
.pgc-unknown{visibility:hidden;}
.pgc-price-list{font-family:var(--pgc-font-display);font-size:15px;color:var(--pgc-text-faint);text-decoration:line-through;}
.pgc-tag{padding:3px 7px;font-size:9.5px;font-weight:600;letter-spacing:.5px;text-transform:uppercase;}
.pgc-tag-member{color:var(--pgc-wishlist);background:var(--pgc-wishlist-tint);}
.pgc-tag-sale{color:var(--pgc-surface);background:var(--pgc-wishlist);}
.pgc-savings{margin:0;font-size:11.5px;color:var(--pgc-text-muted);}
.pgc-includes{margin:0;font-size:11.5px;line-height:1.4;color:var(--pgc-text-muted);}
.pgc-bottom{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;}
.pgc-control{display:flex;flex-direction:column;gap:8px;align-items:flex-start;}
.pgc-stepper{display:flex;}
.pgc-step{display:flex;align-items:center;justify-content:center;width:40px;height:40px;border:1px solid var(--pgc-border);background:var(--pgc-surface);color:var(--pgc-text-primary);cursor:pointer;}
.pgc-step:disabled{opacity:.4;cursor:default;}
.pgc-step-qty{min-width:24px;height:40px;display:flex;align-items:center;justify-content:center;padding:0 18px;border-top:1px solid var(--pgc-border);border-bottom:1px solid var(--pgc-border);font-size:16px;font-weight:500;color:var(--pgc-text-primary);}
.pgc-step-heart{border-color:var(--pgc-wishlist);background:var(--pgc-wishlist-tint);color:var(--pgc-wishlist);}
.pgc-badge{padding:4px 8px;font-size:9.5px;font-weight:600;letter-spacing:1px;text-transform:uppercase;}
.pgc-badge-neutral{color:var(--pgc-text-secondary);background:var(--pgc-badge-neutral-bg);}
.pgc-badge-wishlist{color:var(--pgc-wishlist);background:var(--pgc-wishlist-tint);}
.pgc-line-status{font-size:11px;line-height:1.3;color:var(--pgc-text-muted);}
.pgc-line-status-failed{color:var(--pgc-wishlist);}
.pgc-total-side{display:flex;flex-direction:column;align-items:flex-end;gap:2px;}
.pgc-total-label{font-size:9px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:var(--pgc-text-faint);}
.pgc-total-was{font-size:12px;color:var(--pgc-text-faint);text-decoration:line-through;}
.pgc-total-value{font-family:var(--pgc-font-display);font-size:20px;color:var(--pgc-text-primary);}
.pgc-split{display:flex;flex-direction:column;align-items:flex-end;gap:6px;}
.pgc-split-purchase{font-size:13px;font-weight:600;color:var(--pgc-text-primary);}
.pgc-split-wishlist{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--pgc-text-muted);}
.pgc-split-note{font-size:9px;font-style:italic;color:var(--pgc-text-faint);}
.pgc-promos{display:flex;flex-direction:column;gap:8px;padding:16px 0 4px;}
.pgc-promo{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--pgc-wishlist);background:var(--pgc-wishlist-tint);}
.pgc-promo-row{display:flex;align-items:baseline;gap:8px;}
.pgc-promo-title{font-size:11px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:var(--pgc-wishlist);}
.pgc-promo-nudge{font-size:12.5px;line-height:1.4;color:var(--pgc-text-secondary);}
.pgc-promo-bar{height:4px;width:100%;background:var(--pgc-badge-neutral-bg);overflow:hidden;}
.pgc-promo-bar-fill{height:100%;background:var(--pgc-wishlist);transition:width .25s;}
.pgc-total-promo{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12.5px;color:var(--pgc-wishlist);}
.pgc-total-promo-name{display:flex;align-items:center;gap:6px;min-width:0;}
.pgc-total-promo-name span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.pgc-total-promo-amt{flex:0 0 auto;font-family:var(--pgc-font-display);}
.pgc-total-save{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:600;color:var(--pgc-wishlist);}
.pgc-total-final{display:flex;flex-direction:column;gap:2px;}
.pgc-total-final-note{font-size:11px;color:var(--pgc-text-faint);}
.pgc-error{margin:0;padding:12px 24px;border-top:1px solid var(--pgc-border);font-size:14px;color:var(--pgc-wishlist);}
.pgc-footer{padding:20px 24px;border-top:1px solid var(--pgc-border);background:var(--pgc-surface);display:flex;flex-direction:column;gap:16px;}
.pgc-totals{display:flex;flex-direction:column;gap:8px;}
.pgc-total-purchase{display:flex;align-items:center;gap:10px;}
.pgc-total-sub-label{font-size:13px;font-weight:600;color:var(--pgc-text-primary);}
.pgc-total-sub-label.is-empty,.pgc-total-sub.is-empty{color:var(--pgc-text-faint);}
.pgc-total-sub{font-family:var(--pgc-font-display);font-size:20px;color:var(--pgc-text-primary);}
.pgc-total-wishlist{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--pgc-text-muted);}
.pgc-primary{width:100%;padding:16px 0;border:0;border-radius:var(--pgc-radius);background:var(--pgc-accent);color:var(--pgc-accent-text);font-family:var(--pgc-font-body);font-size:12px;font-weight:500;letter-spacing:3px;text-transform:uppercase;cursor:pointer;transition:opacity .15s;}
.pgc-primary:hover{opacity:.9;}
.pgc-primary:disabled{opacity:.4;cursor:not-allowed;}
.pgc-primary.is-processing{opacity:.7;cursor:default;}
`;

interface LineItemProps {
  view: CartLineView;
  showImage: boolean;
  disabled: boolean;
  includesCaption: (components: readonly CartLineComponent[]) => string;
  recipientCaption: (giftCard: CartLineGiftCard) => string;
  ticketCopy?: CartTicketCopy;
  priceFailedMessage: string;
  retryLabel: string;
  onRetry?: () => void;
  onRemove: () => void;
  onUpdateQuantity: (quantity: number) => void;
  onWishlistAdd?: () => void;
}

function LineItem({
  view,
  showImage,
  disabled,
  includesCaption,
  recipientCaption,
  ticketCopy,
  priceFailedMessage,
  retryLabel,
  onRetry,
  onRemove,
  onUpdateQuantity,
  onWishlistAdd,
}: LineItemProps) {
  // A gift card (or any line whose quantity is fixed) can only be removed.
  const removeOnly = view.quantityFixed === true || view.giftCard !== undefined;
  const recipient = view.giftCard ? recipientCaption(view.giftCard) : '';
  const hasDiscount = view.listPrice != null && view.listPrice > view.unitPrice;
  const wishlistQty = view.wishlistQty ?? 0;
  const purchaseTotal = view.unitPrice * view.purchaseQty;
  const wasTotal = (view.listPrice ?? 0) * view.purchaseQty;
  // Two ticket types of one event share its title: the controls name the type.
  const controlName = view.event ? `${view.title} ${view.event.ticketClassName}` : view.title;
  const isWishlistCell = view.mode === 'at-limit' || view.mode === 'wishlist-only';

  return (
    <li className="pgc-item">
      {showImage ? (
        <div className="pgc-img">
          {view.imageUrl ? <img src={view.imageUrl} alt="" /> : null}
          {view.mode === 'wishlist-only' ? (
            <span className="pgc-img-heart"><HeartIcon size={14} /></span>
          ) : null}
        </div>
      ) : null}

      <div className="pgc-main">
        <div className="pgc-name-row">
          <span className="pgc-name">{view.title}</span>
          {view.format ? <span className="pgc-format">{view.format}</span> : null}
          <button
            type="button"
            className="pgc-remove"
            onClick={onRemove}
            disabled={disabled}
            aria-label={view.event ? `Remove ${controlName}` : undefined}
          >
            Remove
          </button>
        </div>
        {view.components && view.components.length > 0 ? (
          <p className="pgc-includes">{includesCaption(view.components)}</p>
        ) : null}
        {recipient ? <p className="pgc-includes pgc-recipient">{recipient}</p> : null}
        {view.event && ticketCopy ? (
          <p className="pgc-includes">{ticketCopy.caption(view.event)}</p>
        ) : null}

        {view.priceStatus === 'failed' ? (
          <p className="pgc-price-failed" role="alert">
            {priceFailedMessage}{' '}
            {/* A line that isn't saved has no price to read yet. */}
            {onRetry && view.syncStatus !== 'failed' ? (
              <button type="button" className="pgc-retry" onClick={onRetry}>
                {retryLabel}
              </button>
            ) : null}
          </p>
        ) : view.priceStatus === 'loading' ? (
          <div className="pgc-price-row">
            <span className="pgc-price pgc-price-waiting">
              <span className="pgc-status">Loading price</span>
            </span>
          </div>
        ) : (
          <div className="pgc-price-row">
            <span className="pgc-price">{formatUsdCents(view.unitPrice)}</span>
            {hasDiscount ? (
              <span className="pgc-price-list">{formatUsdCents(view.listPrice as number)}</span>
            ) : null}
            {view.discount ? (
              <span className={`pgc-tag pgc-tag-${view.discount.kind}`}>{view.discount.label}</span>
            ) : null}
          </div>
        )}
        {view.discount?.note && !view.priceStatus ? <p className="pgc-savings">{view.discount.note}</p> : null}

        <div className="pgc-bottom">
          <div className="pgc-control">
            {removeOnly ? null : (
            <div className="pgc-stepper">
              <button
                type="button"
                className="pgc-step"
                onClick={() => onUpdateQuantity(view.purchaseQty - 1)}
                disabled={disabled || view.purchaseQty <= 0}
                aria-label={`Decrease ${controlName} quantity`}
              >
                <MinusIcon />
              </button>
              <span className="pgc-step-qty">
                {view.mode === 'wishlist-only' ? wishlistQty : view.purchaseQty}
              </span>
              {isWishlistCell ? (
                <button
                  type="button"
                  className="pgc-step pgc-step-heart"
                  onClick={() => onWishlistAdd?.()}
                  disabled={disabled || !onWishlistAdd}
                  aria-label={`Add ${view.title} to wishlist`}
                >
                  <HeartIcon />
                </button>
              ) : (
                <button
                  type="button"
                  className="pgc-step"
                  onClick={() => onUpdateQuantity(view.purchaseQty + 1)}
                  disabled={disabled}
                  aria-label={`Increase ${controlName} quantity`}
                >
                  <PlusIcon />
                </button>
              )}
            </div>
            )}
            {view.stockBadge ? (
              <span
                className={`pgc-badge ${
                  view.stockBadge.kind === 'low-stock' ? 'pgc-badge-neutral' : 'pgc-badge-wishlist'
                }`}
              >
                {view.stockBadge.label}
              </span>
            ) : null}
            {view.syncStatus ? (
              <span
                className={`pgc-line-status${
                  view.syncStatus === 'failed' ? ' pgc-line-status-failed' : ''
                }`}
                role={view.syncStatus === 'failed' ? 'alert' : undefined}
              >
                {view.syncMessage ??
                  (view.syncStatus === 'failed'
                    ? CHANGE_NOT_SAVED
                    : 'Saving...')}
              </span>
            ) : null}
          </div>

          {view.mode === 'wishlist-only' ? null : wishlistQty > 0 ? (
            <div className="pgc-split">
              {view.priceStatus ? null : (
                <span className="pgc-split-purchase">{formatUsdCents(purchaseTotal)}</span>
              )}
              <span className="pgc-split-wishlist">
                <HeartIcon size={12} />
                {bottlesLabel(wishlistQty)}
              </span>
              <span className="pgc-split-note">requested — not yet charged</span>
            </div>
          ) : view.priceStatus ? null : (
            <div className="pgc-total-side">
              <span className="pgc-total-label">Line total</span>
              {hasDiscount ? <span className="pgc-total-was">{formatUsdCents(wasTotal)}</span> : null}
              <span className="pgc-total-value">{formatUsdCents(purchaseTotal)}</span>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

function focusClose(panel: HTMLElement | null) {
  panel?.querySelector<HTMLElement>('[data-pgc-initial-focus]')?.focus();
}

/**
 * Pure presentational cart sheet — the functional-core view. Receives all data
 * and handlers as props so it renders identically in the app, Storybook, and
 * tests. The connected `CartSidebar` wires it to the cart store.
 */
export function CartSidebarView({
  theme,
  open = true,
  brandEyebrow,
  title = 'Cart',
  emptyMessage = 'Your cart is empty.',
  browseHref,
  browseLabel = 'Browse wines',
  savedCart = null,
  savedCartMessage = savedCartText,
  savedCartLabel = 'View saved cart',
  loading = false,
  failed = false,
  subtotalFailed = false,
  priceFailedMessage = "The price didn't load.",
  cartFailedMessage = "Your cart didn't load.",
  retryLabel = 'Try again',
  onRetry,
  mutating = false,
  linesDisabled = false,
  errorMessage = null,
  lines,
  promotions = [],
  quote,
  includesCaption = bundleIncludesCaption,
  recipientCaption = giftCardRecipientCaption,
  ticketCopy,
  onClose,
  onRemove,
  onUpdateQuantity,
  onCheckout,
  onWishlistAdd,
}: CartSidebarViewProps) {
  const panelRef = useRef<HTMLElement>(null);
  const titleId = useId();

  // A line whose add failed is not in the cart.
  const added = lines.filter((line) => !line.notAdded);
  const purchaseCount = added.reduce((sum, v) => sum + v.purchaseQty, 0);
  const purchaseSubtotal =
    quote?.subtotal ?? added.reduce((sum, v) => sum + v.unitPrice * v.purchaseQty, 0);
  // An amount that isn't known is left out, never $0.
  const isPriceMissing = added.some((line) => line.priceStatus);
  const isSubtotalUnknown = failed || loading || subtotalFailed || isPriceMissing;
  // One Try again: beside a price that is missing, or else in the subtotal's place.
  const hasPriceRetry = lines.some((line) => line.priceStatus && line.syncStatus !== 'failed');
  const showsSubtotalRetry = subtotalFailed && !hasPriceRetry && onRetry !== undefined;
  const wishlistCount = lines.reduce((sum, v) => sum + (v.wishlistQty ?? 0), 0);
  const wishlistSubtotal = lines.reduce((sum, v) => sum + v.unitPrice * (v.wishlistQty ?? 0), 0);

  const appliedPromos = promotions.filter((promo) => promo.applied);
  const nudgePromos = promotions.filter((promo) => !promo.applied && promo.nudge);
  const promoSavings = isSubtotalUnknown
    ? 0
    : (quote?.savings ?? appliedPromos.reduce((sum, promo) => sum + (promo.savings ?? 0), 0));

  const isEmpty = lines.length === 0;
  const isWishlistOnly = purchaseCount === 0 && wishlistCount > 0;
  const hasFailedLines = lines.some((line) => line.syncStatus === 'failed' && !line.canCheckout);
  const primaryLabel = mutating
    ? 'Saving...'
    : hasFailedLines
      ? 'Review cart'
      : isWishlistOnly
        ? 'Submit requests'
        : 'Checkout';

  // The newest `onClose`, so that a caller's new function each render does not
  // set the open sheet up again, which would move the focus.
  const latestOnClose = useRef(onClose);
  useEffect(() => {
    latestOnClose.current = onClose;
  });

  // Escape to close, initial focus, and body scroll lock while open.
  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') latestOnClose.current();
    }
    document.addEventListener('keydown', onKeyDown);

    focusClose(panelRef.current);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflow;
      previouslyFocused?.focus?.();
    };
  }, [open]);

  // A removed line takes the focused button with it: stay inside the sheet.
  const lineCount = lines.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a line goes.
  useEffect(() => {
    if (open && document.activeElement === document.body) focusClose(panelRef.current);
  }, [lineCount]);

  if (!open) return null;

  const savedCartLine = savedCart ? (
    <p className="pgc-saved">
      <span>{savedCartMessage(savedCart.itemCount)}</span>
      <a className="pgc-saved-link" href={savedCart.url} onClick={onClose}>
        {savedCartLabel}
      </a>
    </p>
  ) : null;

  return (
    <>
      <style>{STYLES}</style>
      <div className="pgc-scrim" onClick={onClose} aria-hidden="true" />
      <aside
        ref={panelRef}
        className="pgc-root"
        style={themeToVars(theme)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="pgc-header">
          <div>
            {brandEyebrow ? <p className="pgc-eyebrow">{brandEyebrow}</p> : null}
            <h2 className="pgc-title" id={titleId}>{title}</h2>
          </div>
          <button
            type="button"
            className="pgc-close"
            onClick={onClose}
            aria-label="Close cart"
            data-pgc-initial-focus
          >
            <XIcon />
          </button>
        </header>

        <div className="pgc-body">
          {loading ? (
            <p className="pgc-note">Loading cart…</p>
          ) : failed ? (
            <div className="pgc-empty" role="alert">
              <p className="pgc-empty-title">{cartFailedMessage}</p>
              {onRetry ? (
                <button type="button" className="pgc-retry" onClick={onRetry}>
                  {retryLabel}
                </button>
              ) : null}
            </div>
          ) : isEmpty ? (
            <div className="pgc-empty">
              <p className="pgc-empty-title">{emptyMessage}</p>
              {browseHref ? (
                <a className="pgc-empty-link" href={browseHref} onClick={onClose}>
                  {browseLabel}
                </a>
              ) : null}
              {savedCartLine}
            </div>
          ) : (
            <>
              {nudgePromos.length > 0 ? (
                <div className="pgc-promos">
                  {nudgePromos.map((promo) => (
                    <div key={promo.id} className="pgc-promo">
                      <div className="pgc-promo-row">
                        <span className="pgc-promo-title">{promo.title}</span>
                      </div>
                      <span className="pgc-promo-nudge">{promo.nudge}</span>
                      {typeof promo.progress === 'number' ? (
                        <div className="pgc-promo-bar">
                          <div
                            className="pgc-promo-bar-fill"
                            style={{ width: `${Math.round(Math.max(0, Math.min(1, promo.progress)) * 100)}%` }}
                          />
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
              <ul className="pgc-lines">
                {lines.map((view) => (
                  <LineItem
                    key={view.id}
                    view={view}
                    showImage={theme.showLineImages ?? true}
                    disabled={linesDisabled}
                    includesCaption={includesCaption}
                    recipientCaption={recipientCaption}
                    ticketCopy={ticketCopy}
                    priceFailedMessage={priceFailedMessage}
                    retryLabel={retryLabel}
                    onRetry={onRetry}
                    onRemove={() => onRemove(view.id)}
                    onUpdateQuantity={(quantity) => onUpdateQuantity(view.id, quantity)}
                    onWishlistAdd={onWishlistAdd ? () => onWishlistAdd(view) : undefined}
                  />
                ))}
              </ul>
              {savedCartLine}
            </>
          )}
        </div>

        {errorMessage && !failed ? <p className="pgc-error">{errorMessage}</p> : null}

        <footer className="pgc-footer">
          <div className="pgc-totals">
            <div className={`pgc-total-purchase${isSubtotalUnknown && !showsSubtotalRetry ? ' pgc-unknown' : ''}`}>
              {/* No count: a bundle or a gift card is one line but not one bottle, and the
                  lines above already show what's in the cart. */}
              <span className={`pgc-total-sub-label${isEmpty ? ' is-empty' : ''}`}>Subtotal</span>
              {showsSubtotalRetry ? (
                <button type="button" className="pgc-retry" onClick={onRetry}>
                  {retryLabel}
                </button>
              ) : (
                <span className={`pgc-total-sub${isEmpty ? ' is-empty' : ''}`}>
                  {isSubtotalUnknown ? '\u00a0' : formatUsdCents(purchaseSubtotal)}
                </span>
              )}
            </div>
            {wishlistCount > 0 ? (
              <div className="pgc-total-wishlist">
                <HeartIcon size={13} />
                <span>{wishlistCount} wishlisted</span>
                {isPriceMissing ? null : <span>({formatUsdCents(wishlistSubtotal)})</span>}
              </div>
            ) : null}
            {appliedPromos.map((promo) => (
              <div key={promo.id} className="pgc-total-promo">
                <span className="pgc-total-promo-name">
                  <CheckIcon />
                  <span>{promo.title}</span>
                </span>
                {promo.savings && !isSubtotalUnknown ? (
                  <span className="pgc-total-promo-amt">−{formatUsdCents(promo.savings)}</span>
                ) : null}
              </div>
            ))}
            {promoSavings > 0 ? (
              <div className="pgc-total-save">
                <span>You save</span>
                <span>{formatUsdCents(promoSavings)}</span>
              </div>
            ) : null}
            {promoSavings > 0 ? (
              <div className="pgc-total-final">
                <div className="pgc-total-purchase">
                  <span className="pgc-total-sub-label">Total</span>
                  <span className="pgc-total-sub">
                    {formatUsdCents(Math.max(0, purchaseSubtotal - promoSavings))}
                  </span>
                </div>
                <span className="pgc-total-final-note">Before shipping and tax</span>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className={`pgc-primary${mutating ? ' is-processing' : ''}`}
            disabled={isEmpty || mutating || hasFailedLines}
            onClick={onCheckout}
          >
            {primaryLabel}
          </button>
        </footer>

        {/* Here from the opening, so that a screen reader hears the sentence arrive. */}
        <div className="pgc-status" role="status">
          {savedCart && !loading ? savedCartMessage(savedCart.itemCount) : null}
        </div>
      </aside>
    </>
  );
}

/**
 * Connected cart sidebar — the imperative shell. Wires the cart store to the
 * pure `CartSidebarView`. This is what sites mount.
 */
export function CartSidebar({
  theme,
  brandEyebrow,
  title,
  emptyMessage,
  browseHref,
  browseLabel,
  savedCartMessage,
  savedCartLabel,
  promotions,
  includesCaption,
  recipientCaption,
  ticketCopy,
  priceFailedMessage,
  cartFailedMessage,
  retryLabel,
  mapLine,
  onWishlistAdd,
}: CartSidebarProps) {
  const {
    cart,
    checkout,
    closeCart,
    error,
    isLoading,
    isMutating,
    isSigningOut,
    isSidebarOpen,
    lineSync,
    lines,
    removeItem,
    retryRead,
    updateQuantity,
  } = useCartSidebar();
  const savedCart = useSavedCart(isSidebarOpen);

  const currency: CartCurrency = cart?.currency ?? 'USD';
  const views = useMemo(
    () =>
      lines.map((line) => {
        const mapped = mapLine ? mapLine(line, currency) : defaultMapLine(line);
        const view = line.priceStatus ? { ...mapped, priceStatus: line.priceStatus } : mapped;
        const sync = lineSync[line.id];
        if (!sync) return view;

        return {
          ...view,
          syncStatus: sync.status,
          canCheckout: sync.canCheckout,
          notAdded: sync.notAdded,
          syncMessage: sync.error && errorText(sync.error, ticketCopy),
        };
      }),
    [lines, mapLine, currency, lineSync, ticketCopy],
  );
  const displayPromotions = promotions ?? cart?.promotions ?? [];

  return (
    <CartSidebarView
      theme={theme}
      open={isSidebarOpen}
      brandEyebrow={brandEyebrow}
      title={title}
      emptyMessage={emptyMessage}
      browseHref={browseHref}
      browseLabel={browseLabel}
      savedCart={savedCart}
      savedCartMessage={savedCartMessage}
      savedCartLabel={savedCartLabel}
      loading={isLoading}
      failed={!cart && error !== null && !isLoading}
      subtotalFailed={cart?.subtotalFailed}
      priceFailedMessage={priceFailedMessage}
      cartFailedMessage={cartFailedMessage}
      retryLabel={retryLabel}
      onRetry={retryRead}
      mutating={isMutating || isSigningOut}
      linesDisabled={isSigningOut}
      errorMessage={error && errorText(error, ticketCopy)}
      lines={views}
      promotions={displayPromotions}
      quote={promotions ? undefined : cart?.quote}
      includesCaption={includesCaption}
      recipientCaption={recipientCaption}
      ticketCopy={ticketCopy}
      onClose={closeCart}
      onRemove={(id) => void removeItem(id)}
      onUpdateQuantity={(id, quantity) => void updateQuantity(id, quantity)}
      onCheckout={() =>
        void checkout().catch((refused: unknown) => {
          // The cart says why on each refused ticket line; it is no fault.
          if (toCartErrorPayload(refused).code !== 'ticket_refused') throw refused;
        })
      }
      onWishlistAdd={onWishlistAdd}
    />
  );
}

export default CartSidebar;
