// Functional core for local-first cart math. These pure reducers compute the
// next cart snapshot for a mutation BEFORE the network round-trip, so the UI can
// update immediately and reconcile with the authoritative server snapshot when
// it arrives. The imperative shell (`cart-store`) owns the side effects; this
// module owns the math and is exhaustively unit-tested.
import type {
  AddToCartInput,
  BundleChoice,
  CartAddInput,
  CartLine,
  CartLineConfiguration,
  CartSnapshot,
} from './cart-types.js';

/** Identity used to merge a re-add into an existing line. Mirrors the mock
 * cart store's keying so optimistic merges match what the server would do. */
export function cartLineKey(parts: {
  productId?: string;
  purchaseOptionId?: string;
  variantId?: string;
  sku?: string;
}): string {
  if (parts.purchaseOptionId) return `purchaseOption:${parts.purchaseOptionId}`;
  if (parts.variantId) return `variant:${parts.variantId}`;
  if (parts.sku) return `sku:${parts.sku}`;
  return parts.productId ? `product:${parts.productId}` : '';
}

type CartLineIdentity = {
  productId?: string;
  purchaseOptionId?: string;
  variantId?: string;
  sku?: string;
};

/** Whether `a` and `b` are the same purchasable line. The most specific id
 * both sides carry decides alone: purchaseOptionId, then variantId, then sku.
 * productId is the product slug, shared by every variation (a 750 and its
 * magnum, a hat's three colours), so it only decides for legacy lines where
 * neither side carries a variation id. */
export function sameCartLine(a: CartLineIdentity, b: CartLineIdentity): boolean {
  if (a.purchaseOptionId && b.purchaseOptionId) return a.purchaseOptionId === b.purchaseOptionId;
  if (a.variantId && b.variantId) return a.variantId === b.variantId;
  if (a.sku && b.sku) return a.sku === b.sku;
  if (hasVariationId(a) || hasVariationId(b)) return false;
  return !!a.productId && a.productId === b.productId;
}

function hasVariationId(line: CartLineIdentity): boolean {
  return Boolean(line.purchaseOptionId || line.variantId);
}

/** A configured bundle's choice in one canonical form: units summed per
 * candidate, candidates and modifiers sorted. Two equal choices give the same
 * key whatever order the shopper picked in; the platform joins them onto one
 * line, so the cart does too. */
export function bundleConfigurationKey(
  productVariationId: string,
  configuration: { choices: readonly BundleChoice[]; modifierIds?: readonly string[] },
): string {
  const units = new Map<string, number>();
  for (const choice of configuration.choices) {
    units.set(
      choice.candidateVariationId,
      (units.get(choice.candidateVariationId) ?? 0) + choice.units,
    );
  }
  const choices = [...units.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, count]) => `${id}x${count}`)
    .join(',');
  const modifiers = [...(configuration.modifierIds ?? [])].sort().join(',');
  return `${productVariationId}|${choices}|${modifiers}`;
}

/** Whether `line` is the line `input` adds to. A gift card never joins a
 * line (every card is its own). A configured bundle joins only the line with
 * the same bundle and the same choice. A product joins its variation's line,
 * never a gift card's or a configured bundle's. */
export function sameCartLineForAdd(line: CartLine, input: CartAddInput): boolean {
  switch (input.kind) {
    case 'gift-card':
      return false;
    case 'configured-bundle':
      return (
        line.configuration !== undefined &&
        line.purchaseOptionId === input.productVariationId &&
        bundleConfigurationKey(input.productVariationId, line.configuration) ===
          bundleConfigurationKey(input.productVariationId, input)
      );
    default:
      return !line.giftCard && !line.configuration && sameCartLine(line, input);
  }
}

/** Temporary id for an optimistically-added line of any kind. A gift card's
 * comes from `nonce` (each card is its own line); the others are derived from
 * what they add, so a second equal add merges rather than duplicating. */
export function optimisticAddLineId(input: CartAddInput, nonce: string): string {
  switch (input.kind) {
    case 'gift-card':
      return `opt:giftCard:${nonce}`;
    case 'configured-bundle':
      return `opt:bundle:${bundleConfigurationKey(input.productVariationId, input)}`;
    default:
      return optimisticLineId(input);
  }
}

/** Temporary id for an optimistically-added line. Deterministic (derived from
 * the line key) so a second add of the same product merges rather than
 * duplicating. The id is replaced by the real one when the server snapshot
 * reconciles, so it only needs to be stable within the optimistic window. */
export function optimisticLineId(input: AddToCartInput): string {
  return `opt:${cartLineKey(input)}`;
}

/** True for ids minted by `optimisticLineId` — i.e. lines the server has not
 * acknowledged yet. The shell uses this to avoid sending edits that reference an
 * id the server does not know. */
export function isOptimisticLineId(id: string): boolean {
  return id.startsWith('opt:');
}

function normalizeQuantity(quantity: number, fallback: number): number {
  return Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : fallback;
}

export function totalsOf(lines: readonly CartLine[]) {
  return {
    itemCount: lines.reduce((total, line) => total + line.quantity, 0),
    subtotal: lines.reduce((total, line) => total + line.quantity * line.unitPrice, 0),
  };
}

/** Active lines (quantity > 0) and the totals derived from them. Wishlist /
 * discount enrichment is presentation-only and lives in the view-model, so the
 * snapshot subtotal stays a plain charged sum here. */
function withTotals(cart: CartSnapshot, lines: CartLine[], now: () => string): CartSnapshot {
  const active = lines.filter((line) => line.quantity > 0);
  return {
    ...cart,
    lines: active,
    ...totalsOf(active),
    updatedAt: now(),
  };
}

const defaultNow = () => new Date().toISOString();

export interface ApplyOptions {
  now?: () => string;
}

export interface ApplyAddOptions extends ApplyOptions {
  /** The new line's id when the add starts one. Default:
   * `optimisticAddLineId(input, '')`; pass a fresh one for each gift card. */
  lineId?: string;
}

/** Optimistically add `input` to `cart`: merge into the line it joins or append
 * a new one using the caller-supplied display facts (title/price/image). */
export function applyAddItem(
  cart: CartSnapshot,
  input: CartAddInput,
  options: ApplyAddOptions = {},
): CartSnapshot {
  const now = options.now ?? defaultNow;
  const lines = cart.lines.map((line) => ({ ...line }));
  const lineId = options.lineId ?? optimisticAddLineId(input, '');

  if (input.kind === 'gift-card') {
    lines.push(giftCardLine(input, lineId));
    return withTotals(cart, lines, now);
  }

  const quantity = Math.max(1, normalizeQuantity(input.quantity ?? 1, 1));
  const existing = lines.find((line) => sameCartLineForAdd(line, input));

  if (existing) {
    existing.quantity += quantity;
    // The price the page just showed is newer than the line's.
    const unitPrice = shownPrice(input);
    if (unitPrice !== undefined) Object.assign(existing, { unitPrice, priceStatus: undefined });
  } else if (input.kind === 'configured-bundle') {
    lines.push(configuredBundleLine(input, lineId, quantity));
  } else {
    lines.push({
      id: lineId,
      productId: input.productId,
      purchaseOptionId: input.purchaseOptionId,
      variantId: input.variantId,
      sku: input.sku,
      title: input.display?.title ?? 'Item',
      quantity,
      ...linePrice(shownPrice(input)),
      imageUrl: input.display?.imageUrl,
      ...(input.display?.components ? { components: input.display.components } : {}),
      ...(input.event ? { event: input.event } : {}),
    });
  }

  return withTotals(cart, lines, now);
}

/** A price the page doesn't know waits for the cart's answer. */
function linePrice(cents: number | undefined): Pick<CartLine, 'unitPrice' | 'priceStatus'> {
  return cents === undefined ? { unitPrice: 0, priceStatus: 'loading' } : { unitPrice: cents };
}

/** The price the page showed for an add, if it knew it. */
function shownPrice(input: Exclude<CartAddInput, { kind: 'gift-card' }>) {
  const expected = input.kind === 'configured-bundle' ? input.expectedUnitPriceCents : undefined;
  return input.display?.unitPrice ?? expected;
}

function giftCardLine(input: Extract<CartAddInput, { kind: 'gift-card' }>, id: string): CartLine {
  return {
    id,
    productId: input.productSlug ?? input.productId,
    title: input.display?.title ?? 'Gift card',
    quantity: 1,
    unitPrice: input.amountCents,
    imageUrl: input.display?.imageUrl,
    giftCard: {
      amountCents: input.amountCents,
      recipientEmail: input.recipientEmail,
      ...(input.message === undefined ? {} : { message: input.message }),
    },
    quantityFixed: true,
  };
}

function configuredBundleLine(
  input: Extract<CartAddInput, { kind: 'configured-bundle' }>,
  id: string,
  quantity: number,
): CartLine {
  const configuration: CartLineConfiguration = {
    choices: input.choices.map(({ candidateVariationId, units }) => ({
      candidateVariationId,
      units,
    })),
    modifierIds: [...(input.modifierIds ?? [])],
  };
  return {
    id,
    productId: input.productSlug ?? input.productVariationId,
    purchaseOptionId: input.productVariationId,
    variantId: input.productVariationId,
    title: input.display?.title ?? 'Item',
    quantity,
    ...linePrice(shownPrice(input)),
    imageUrl: input.display?.imageUrl,
    ...(input.display?.components ? { components: input.display.components } : {}),
    configuration,
  };
}

/** Optimistically set a line's quantity (0 removes it). Unknown ids are a no-op
 * so a stale edit can never inflate the cart. */
export function applyUpdateItem(
  cart: CartSnapshot,
  lineId: string,
  quantity: number,
  options: ApplyOptions = {},
): CartSnapshot {
  const now = options.now ?? defaultNow;
  const lines = cart.lines.map((line) =>
    line.id === lineId ? { ...line, quantity: normalizeQuantity(quantity, line.quantity) } : line,
  );
  return withTotals(cart, lines, now);
}

/** The platform's line for a displayed one, if the answer has it. */
type ServerLineOf = (line: CartLine) => CartLine | undefined;

/** The cart as the platform has it: its lines, quantities and prices. A line
 * already shown keeps its place, id, title, picture and caption. */
export function takeServerCart(
  cart: CartSnapshot,
  serverCart: CartSnapshot,
  serverLineOf: ServerLineOf,
  options: ApplyOptions = {},
): CartSnapshot {
  const shown = new Set<CartLine>();
  const kept = cart.lines.flatMap((line) => {
    const serverLine = serverLineOf(line);
    if (!serverLine) return [];
    shown.add(serverLine);
    const { quantity, unitPrice, priceStatus } = serverLine;
    return [{ ...line, quantity, unitPrice, priceStatus }];
  });
  const added = serverCart.lines.filter((line) => !shown.has(line));
  return withTotals({ ...cart, ...serverCart }, [...kept, ...added], options.now ?? defaultNow);
}

/** Optimistically drop a line. */
export function applyRemoveItem(
  cart: CartSnapshot,
  lineId: string,
  options: ApplyOptions = {},
): CartSnapshot {
  const now = options.now ?? defaultNow;
  const lines = cart.lines.filter((line) => line.id !== lineId);
  return withTotals(cart, lines, now);
}
