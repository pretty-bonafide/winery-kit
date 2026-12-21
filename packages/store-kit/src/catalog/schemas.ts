import { z } from 'zod';

// Mirror the catalog GET 200 schemas in wine-turbo/docs/api/public-v1.openapi.json.
// Keep list-only fields and the detail purchase descriptor separate.

const variation = z.object({
  id: z.string(),
  price: z.number(),
  sku: z.string().nullable(),
  isDefault: z.boolean(),
  unitName: z.string().nullable(),
  volumeMl: z.number().nullable(),
  title: z.string().nullable(),
  compareAtPrice: z.number().nullable(),
  optionValues: z.array(z.object({ optionId: z.string(), optionValueId: z.string() })),
  derivedTitle: z.string().nullable(),
});
const purchase = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('product') }),
  z.object({
    kind: z.literal('fixed_bundle'),
    components: z.array(
      z.object({
        componentVariationId: z.string(),
        componentProductId: z.string(),
        productName: z.string(),
        variationTitle: z.string().nullable(),
        quantity: z.number(),
        withdrawn: z.boolean(),
        standalonePriceCents: z.number(),
      }),
    ),
  }),
  z.object({
    kind: z.literal('configured_bundle'),
    basePriceCents: z.number(),
    choiceGroups: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        minUnits: z.number(),
        maxUnits: z.number(),
        candidateCap: z.number().nullable(),
        candidates: z.array(
          z.object({
            candidateVariationId: z.string(),
            productId: z.string(),
            productSlug: z.string(),
            name: z.string(),
            variationTitle: z.string().nullable(),
            quantity: z.number(),
            upchargeCents: z.number(),
          }),
        ),
      }),
    ),
  }),
  z.object({
    kind: z.literal('gift_card'),
    amountsCents: z.array(z.number()),
    messageMaxLength: z.int(),
  }),
  z.object({
    kind: z.literal('not_sold_here'),
    cause: z.enum(['reservation', 'ticket', 'on_premise_only', 'requires_modifiers']),
  }),
]);
export const vintageKindSchema = z.enum(['year', 'non_vintage']);
export type VintageKind = z.infer<typeof vintageKindSchema>;

const product = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().regex(/\S/),
  category: z.enum(['wine', 'service', 'gift_card', 'merchandise', 'experience', 'event', 'food']),
  subcategory: z
    .union([
      z.enum(['red', 'white', 'rose', 'sparkling', 'dessert']),
      z.enum([
        'apparel',
        'drinkware',
        'packaging',
        'printed_matter',
        'food',
        'general_merchandise',
      ]),
      z.enum(['tasting', 'seated', 'tour']),
      z.enum(['dinner', 'release_party', 'class', 'other']),
    ])
    .nullable(),
  imageUrl: z.string().optional(),
  varietal: z.string().nullable(),
  ava: z.string().nullable(),
  vineyard: z.string().nullable(),
  wineName: z.string().nullable().default(null),
  vintage: z.number().nullable(),
  vintageKind: vintageKindSchema.nullable().default(null),
  abv: z.number().nullable(),
  ph: z.number().nullable(),
  residualSugar: z.number().nullable(),
  casesProduced: z.number().nullable(),
  varietals: z.array(z.string()),
  awards: z.array(z.object({ title: z.string(), url: z.string().nullable() })),
  galleryImages: z.array(z.string()),
  listingVisibility: z.enum(['listed', 'unlisted']),
  foodPairings: z.array(
    z.object({ title: z.string(), description: z.string().optional(), url: z.string().optional() }),
  ),
  shortDescription: z.string().nullable(),
  description: z.string().nullable(),
  descriptionHtml: z.string().nullable(),
  tastingNotesHtml: z.string().nullable(),
  fermentationNotesHtml: z.string().nullable(),
  options: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      position: z.number(),
      values: z.array(
        z.object({ id: z.string(), optionId: z.string(), value: z.string(), position: z.number() }),
      ),
    }),
  ),
  supportedFulfillmentModes: z.array(
    z.enum(['PICKUP', 'SHIPPING', 'FREIGHT_FORWARDING', 'LOCAL_DELIVERY', 'DIGITAL', 'ON_PREMISE']),
  ),
  defaultVariation: variation,
  variations: z.array(variation),
  // Optional compatibility fields outside the pinned v1 schemas.
  tastingNotes: z.string().nullish(),
  fermentationNotes: z.string().nullish(),
});
export const listedProductSchema = product.extend({
  issues: z.enum(['none', 'gift_card', 'reservation', 'ticket']),
  kind: z.enum(['fixed', 'configurable']).nullable(),
  purchase: purchase.optional(),
});
export const productDetailSchema = product.extend({
  purchase,
  issues: listedProductSchema.shape.issues.optional(),
  kind: listedProductSchema.shape.kind.optional(),
});
export type PublicProduct =
  | z.infer<typeof listedProductSchema>
  | z.infer<typeof productDetailSchema>;

export const collectionSummarySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  revision: z.number(),
  productCount: z.number(),
});
export const collectionDetailSchema = collectionSummarySchema
  .omit({ productCount: true })
  .extend({
    products: z.array(listedProductSchema),
  })
  .transform((value) => ({ ...value, productCount: value.products.length }));
export type PublicCollectionSummary = z.infer<typeof collectionSummarySchema>;
export type PublicCollectionDetail = z.infer<typeof collectionDetailSchema>;

export const clubSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  clubType: z.enum(['traditional', 'allocation']),
  bottleCount: z.number().nullable(),
  releaseCadence: z.enum(['monthly', 'quarterly', 'twice_yearly', 'yearly']).nullable(),
  estimatedReleasePrice: z.int().nullable(),
  benefitLines: z.array(z.object({ title: z.string(), description: z.string().nullable() })),
  membershipTerms: z.string().nullable(),
  membershipTermsHtml: z.string().nullable(),
  customerCanEnroll: z.boolean(),
  customerCanSkip: z.boolean(),
});
export type PublicClub = z.infer<typeof clubSchema>;
export type PublicClubType = PublicClub['clubType'];
export type PublicClubReleaseCadence = NonNullable<PublicClub['releaseCadence']>;
export type PublicClubBenefitLine = PublicClub['benefitLines'][number];
