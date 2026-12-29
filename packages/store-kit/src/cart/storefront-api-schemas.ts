import { z } from 'zod';
import { isTimeZone } from '../time-zone.js';
import type {
  BundleChoice,
  CartLine,
  CartLineComponent,
  CartLineConfiguration,
  CartLineEvent,
  CartLineGiftCard,
  CartPromotionView,
  CartQuoteTotals,
  CartSnapshot,
} from './cart-types.js';

export const storefrontCartCreateResponseSchema = z.object({
  cartToken: z.string().min(1),
  draftId: z.string().min(1),
});

export const storefrontSavedCartSchema = z.object({ itemCount: z.number().int().positive() });

const storefrontCartLineSchema = z
  .object({
    id: z.string().min(1),
    productVariationId: z.string().min(1).nullable().optional(),
    productSlug: z.string().min(1).nullable().optional(),
    sku: z.string().nullable().optional(),
    name: z.string().min(1),
    unitName: z.string().nullable().optional(),
    storedName: z.string().nullable().optional(),
    listPrice: z.number().optional(),
    basePrice: z.number().optional(),
    price: z.number().optional(),
    imageUrl: z.string().nullable().optional(),
    quantity: z.number().int().min(0),
    // The bundle item a `kind: "component"` item hangs from; null on every line
    // the shopper bought. Absent on a server that predates components.
    parentItemId: z.string().nullable().optional(),
  })
  .passthrough();

// A bundle item's `components` is read apart from the cart response schema so a
// malformed one costs the caption, never the cart.
const storefrontBundleComponentsSchema = z.array(
  z
    .object({
      name: z.string().min(1),
      unitName: z.string().nullable().optional(),
      storedName: z.string().nullable().optional(),
      quantity: z.number().int().positive(),
    })
    .passthrough(),
);

// What a configured bundle's components say was chosen: each chosen candidate's
// variation and its units (`choice.chosenUnits`; the platform's planned typed
// read names it `units`). Read apart from the cart schema, like the caption.
const storefrontChosenComponentsSchema = z.array(
  z
    .object({
      productVariationId: z.string().min(1),
      choice: z
        .object({
          chosenUnits: z.number().int().positive().optional(),
          units: z.number().int().positive().optional(),
        })
        .passthrough()
        .nullable()
        .optional(),
    })
    .passthrough(),
);

// The line's own facts the kit reads to tell a gift card or a configured
// bundle from an ordinary line. Each is optional: a server that predates one
// leaves it out, and a malformed one costs only that reading.
const storefrontLineKindFactsSchema = z
  .object({
    issues: z.string().nullable().optional(),
    giftRecipientEmail: z.string().nullable().optional(),
    giftMessage: z.string().nullable().optional(),
    configurationKey: z.string().nullable().optional(),
    modifiers: z
      .array(z.object({ id: z.string().min(1) }).passthrough())
      .nullable()
      .optional(),
    traits: z.object({ quantityFixed: z.boolean().optional() }).passthrough().nullable().optional(),
  })
  .passthrough();

// A ticket line's event, read apart from the cart schema so a malformed one
// costs the caption, never the cart.
const storefrontLineEventSchema = z.object({
  id: z.string().min(1),
  startsAt: z.iso.datetime(),
  timezone: z.string().refine(isTimeZone),
  ticketClassName: z.string().min(1),
}) satisfies z.ZodType<CartLineEvent>;

export const storefrontCartResponseSchema = z
  .object({
    id: z.string().min(1),
    items: z.array(storefrontCartLineSchema),
    subtotal: z.number().optional(),
    expiresAt: z.string().nullable().optional(),
  })
  .passthrough();

const storefrontPromotionProgressSchema = z
  .object({
    promotionId: z.string().min(1),
    message: z.string().min(1),
    percentComplete: z.number(),
    remainingRequirement: z
      .object({
        type: z.enum(['amount', 'quantity']),
        value: z.number(),
      })
      .optional(),
    hasFreeShipping: z.boolean(),
  })
  .passthrough();

const storefrontAppliedPromotionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().optional(),
    hasFreeShipping: z.boolean(),
  })
  .passthrough();

const storefrontPromotionDisplaySchema = z
  .object({
    progress: z.array(storefrontPromotionProgressSchema),
    appliedPromotions: z.array(storefrontAppliedPromotionSchema),
  })
  .passthrough();

const storefrontQuoteAppliedPromotionAmountSchema = z
  .object({
    promotion: z.object({ id: z.string().min(1) }).passthrough(),
    discountAmount: z.number(),
  })
  .passthrough();

const storefrontQuoteDraftSchema = z
  .object({
    calculation: z
      .object({
        appliedPromotions: z.array(storefrontQuoteAppliedPromotionAmountSchema),
        promotionDisplay: storefrontPromotionDisplaySchema,
        // Without a readable pair the promotions still show.
        subtotal: z.number().optional().catch(undefined),
        totalDiscount: z.number().optional().catch(undefined),
      })
      .passthrough(),
  })
  .passthrough();

const storefrontQuoteResponseSchema = z
  .object({
    drafts: z.array(storefrontQuoteDraftSchema).optional(),
    promotionDisplay: storefrontPromotionDisplaySchema.optional(),
  })
  .passthrough();

export const storefrontCheckoutSessionResponseSchema = z.object({
  checkoutUrl: z.string().url(),
  sessionId: z.string().min(1),
});

export type StorefrontCartCreateResponse = z.output<typeof storefrontCartCreateResponseSchema>;
export type StorefrontCartResponse = z.output<typeof storefrontCartResponseSchema>;
export type StorefrontCheckoutSessionResponse = z.output<
  typeof storefrontCheckoutSessionResponseSchema
>;
type StorefrontPromotionDisplay = z.output<typeof storefrontPromotionDisplaySchema>;

interface NormalizeStorefrontCartOptions {
  now?: () => Date;
}

export function normalizeStorefrontCartResponse(
  response: StorefrontCartResponse,
  options: NormalizeStorefrontCartOptions = {},
): CartSnapshot {
  // The flat item list also carries each wine inside a bundle as a component
  // item hanging from the bundle item. The bundle's own item holds the price
  // and quantity, so the components are not lines: counting them would double
  // the bottles and the money.
  const lines = response.items.filter((item) => item.parentItemId == null).map(normalizeCartLine);

  return {
    id: response.id,
    currency: 'USD',
    itemCount: lines.reduce((total, line) => total + line.quantity, 0),
    // Before promotions, like the lines: the response's own `subtotal` has them
    // taken off already, and the drawer takes the quote's savings off this one.
    subtotal: lines.reduce((total, line) => total + line.unitPrice * line.quantity, 0),
    checkoutUrl: '',
    lines,
    updatedAt: (options.now ?? (() => new Date()))().toISOString(),
  };
}

function normalizeCartLine(item: StorefrontCartResponse['items'][number]): CartLine {
  const facts = storefrontLineKindFactsSchema.safeParse(item);
  const kindFacts = facts.success ? facts.data : {};
  // Before promotions. `price` has this shopper's promotions taken off, a
  // member's price included, and the quote lists the same savings again.
  const knownPrice = item.listPrice ?? item.basePrice ?? item.price;
  const unitPrice = knownPrice ?? 0;
  const giftCard = giftCardOf(kindFacts, unitPrice);
  const configuration = giftCard ? undefined : configurationOf(item, kindFacts);
  const event = storefrontLineEventSchema.safeParse(item.event).data;
  const quantityFixed = giftCard !== undefined || kindFacts.traits?.quantityFixed === true;
  return {
    id: item.id,
    productId: item.productSlug ?? item.productVariationId ?? item.id,
    purchaseOptionId: item.productVariationId ?? undefined,
    variantId: item.productVariationId ?? undefined,
    sku: item.sku ?? undefined,
    // A ticket is titled with its event: its stored name repeats the ticket
    // class, which the caption says.
    title: event ? item.name : cartLineTitle(item),
    quantity: item.quantity,
    unitPrice,
    ...(knownPrice === undefined ? { priceStatus: 'failed' as const } : {}),
    imageUrl: item.imageUrl ?? undefined,
    components: bundleComponentsOf(item),
    ...(giftCard ? { giftCard } : {}),
    ...(configuration ? { configuration } : {}),
    ...(event ? { event } : {}),
    ...(quantityFixed ? { quantityFixed } : {}),
  };
}

type LineKindFacts = z.output<typeof storefrontLineKindFactsSchema>;

// A gift card is a line whose `issues` is `gift_card` (the platform's
// issuance: the line sells stored value, not goods). Its amount is its price.
function giftCardOf(
  facts: Partial<LineKindFacts>,
  unitPrice: number,
): CartLineGiftCard | undefined {
  if (facts.issues !== 'gift_card') return undefined;
  const recipientEmail = facts.giftRecipientEmail?.trim();
  const message = facts.giftMessage?.trim();
  return {
    amountCents: unitPrice,
    ...(recipientEmail ? { recipientEmail } : {}),
    ...(message ? { message } : {}),
  };
}

// A configured bundle is a line with a non-empty `configurationKey`. What was
// chosen is rebuilt from its components (variation + units each); one that
// cannot be read leaves `choices` empty, which no add ever equals, so a new add
// starts its own line rather than joining the wrong one.
function configurationOf(
  item: StorefrontCartResponse['items'][number],
  facts: Partial<LineKindFacts>,
): CartLineConfiguration | undefined {
  if (!facts.configurationKey) return undefined;
  const modifierIds = (facts.modifiers ?? []).map((modifier) => modifier.id);
  const parsed = storefrontChosenComponentsSchema.safeParse(item.components ?? []);
  if (!parsed.success || item.quantity === 0) return { choices: [], modifierIds };
  const choices: BundleChoice[] = [];
  for (const component of parsed.data) {
    const units = component.choice?.chosenUnits ?? component.choice?.units;
    if (units === undefined) return { choices: [], modifierIds };
    choices.push({ candidateVariationId: component.productVariationId, units });
  }
  return { choices, modifierIds };
}

// What ONE bundle holds, from the bundle item's own `components`. Each component
// item's quantity is the bundle line's quantity × its count per bundle, so the
// per-bundle count is the quotient. All or nothing: a partial list would caption
// a box as holding fewer wines than it does, so any component that cannot be
// read (or does not divide evenly) leaves the line without a caption.
function bundleComponentsOf(
  item: StorefrontCartResponse['items'][number],
): CartLineComponent[] | undefined {
  if (item.components === undefined || item.quantity === 0) return undefined;
  const parsed = storefrontBundleComponentsSchema.safeParse(item.components);
  if (!parsed.success || parsed.data.length === 0) return undefined;
  if (parsed.data.some((component) => component.quantity % item.quantity !== 0)) return undefined;

  return parsed.data.map((component) => ({
    title: cartLineTitle(component),
    quantity: component.quantity / item.quantity,
  }));
}

/** The quote's subtotal before promotions and what they take off together.
 * Undefined unless every draft names both. */
export function storefrontQuoteTotals(response: unknown): CartQuoteTotals | undefined {
  const drafts = storefrontQuoteResponseSchema.safeParse(response).data?.drafts ?? [];
  if (drafts.length === 0) return undefined;
  const totals = { subtotal: 0, savings: 0 };
  for (const { calculation } of drafts) {
    if (calculation.subtotal === undefined || calculation.totalDiscount === undefined) return;
    totals.subtotal += calculation.subtotal;
    totals.savings += calculation.totalDiscount;
  }
  return totals;
}

export function normalizeStorefrontQuotePromotions(response: unknown): CartPromotionView[] {
  const parsed = storefrontQuoteResponseSchema.safeParse(response);
  if (!parsed.success) return [];

  const displays: StorefrontPromotionDisplay[] = [];
  if (parsed.data.promotionDisplay) displays.push(parsed.data.promotionDisplay);
  const savingsById = new Map<string, number>();
  for (const draft of parsed.data.drafts ?? []) {
    displays.push(draft.calculation.promotionDisplay);
    for (const entry of draft.calculation.appliedPromotions) {
      const id = entry.promotion.id;
      savingsById.set(id, (savingsById.get(id) ?? 0) + entry.discountAmount);
    }
  }

  const applied = dedupeBy(
    displays.flatMap((display) =>
      display.appliedPromotions.map((promotion): CartPromotionView => {
        const savings = savingsById.get(promotion.id) ?? 0;
        return {
          id: promotion.id,
          title: promotion.name,
          applied: true,
          ...(savings > 0 ? { savings } : {}),
        };
      }),
    ),
    (promotion) => promotion.id,
  );
  const appliedIds = new Set(applied.map((promotion) => promotion.id));
  const progress = dedupeBy(
    displays.flatMap((display) =>
      display.progress.map(
        (promotion): CartPromotionView => ({
          id: promotion.promotionId,
          title: promotion.hasFreeShipping ? 'Free shipping' : 'Promotion',
          applied: false,
          nudge: promotion.message,
          progress: Math.max(0, Math.min(1, promotion.percentComplete / 100)),
        }),
      ),
    ),
    (promotion) => promotion.id,
  ).filter((promotion) => !appliedIds.has(promotion.id));

  return [...progress, ...applied];
}

// storedName is the platform's composed display name for the line ("2022
// Estate Reserve Magnum 1.5 L", "Anniversary Logo Hat — Black"), so it wins.
// Without one, fall back to name + unitName — which alone cannot name an option
// variation (merch has unitName null). optionValues is deliberately not read.
function cartLineTitle(item: {
  name: string;
  unitName?: string | null;
  storedName?: string | null;
}): string {
  const storedName = item.storedName?.trim();
  if (storedName) return storedName;
  return item.unitName ? `${item.name} ${item.unitName}` : item.name;
}

function dedupeBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const id = key(item);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
