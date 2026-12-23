import { z } from 'zod';
import { eventSchema } from '../events/schemas.js';
import {
  clubSchema,
  collectionDetailSchema,
  collectionSummarySchema,
  listedProductSchema,
  type PublicProduct,
  productDetailSchema,
  type VintageKind,
} from './schemas.js';

export type { PublicEvent } from '../events/schemas.js';
export type {
  PublicClub,
  PublicClubBenefitLine,
  PublicClubReleaseCadence,
  PublicClubType,
  PublicCollectionDetail,
  PublicCollectionSummary,
  PublicProduct,
  VintageKind,
} from './schemas.js';
export { vintageKindSchema } from './schemas.js';

export type CatalogConfig = {
  /** Full API root ending in /api/public/v1. */
  baseUrl: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
} & (
  | { publishableKey: string; origin: string; secretKey?: never }
  | { secretKey: string; publishableKey?: never; origin?: never }
);

export class BonafideCatalogError extends Error {
  override name = 'BonafideCatalogError';
  constructor(
    readonly status: number | null,
    readonly url: string,
    readonly retryable: boolean,
    reason: string,
    options?: ErrorOptions,
  ) {
    super(`Catalog GET ${url}: ${reason}`, options);
  }
}

export interface CatalogOptions {
  /** Supply null for the initial read, then the cached response ETag. */
  etag: string | null;
}
export type CatalogResult<T> =
  | { notModified: false; etag: string | null; data: T }
  | { notModified: true; etag: string };

function slugPath(slug: string) {
  if (!slug.trim() || slug === '.' || slug === '..') throw new TypeError('Invalid catalog slug');
  return encodeURIComponent(slug);
}

type Endpoint<Args extends string[], T> = {
  (...args: Args): Promise<T>;
  (...args: [...Args, CatalogOptions]): Promise<CatalogResult<T>>;
};

export interface CatalogReader {
  listClubs: Endpoint<[], z.infer<typeof clubSchema>[]>;
  getClub: Endpoint<[slug: string], z.infer<typeof clubSchema> | null>;
  listEvents: Endpoint<[], z.infer<typeof eventSchema>[]>;
  getEvent: Endpoint<[idOrSlug: string], z.infer<typeof eventSchema> | null>;
  listProducts: Endpoint<[], z.infer<typeof listedProductSchema>[]>;
  getProduct: Endpoint<[slug: string], z.infer<typeof productDetailSchema> | null>;
  listCollections: Endpoint<[], z.infer<typeof collectionSummarySchema>[]>;
  getCollection: Endpoint<[slug: string], z.infer<typeof collectionDetailSchema> | null>;
}

export function createCatalogReader(config: CatalogConfig): CatalogReader;
export function createCatalogReader(config: CatalogConfig) {
  const { fetch: request = globalThis.fetch, timeoutMs = 10000, retries = 2 } = config;
  const base = config.baseUrl.replace(/\/+$/, '');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)
    throw new RangeError('Invalid catalog timeoutMs');
  if (!Number.isInteger(retries) || retries < 0 || retries > 5)
    throw new RangeError('Catalog retries must be 0–5');
  const auth = new Headers();
  if (config.secretKey !== undefined) {
    if (
      !config.secretKey.trim() ||
      config.publishableKey !== undefined ||
      config.origin !== undefined
    )
      throw new TypeError('Expected only a catalog secretKey');
    auth.set('Authorization', `Bearer ${config.secretKey}`);
  } else {
    if (!config.publishableKey?.trim() || !config.origin?.trim())
      throw new TypeError('Catalog requires publishableKey and origin');
    auth.set('X-Publishable-Key', config.publishableKey);
    auth.set('Origin', config.origin);
  }

  async function read<T>(
    path: string,
    schema: z.ZodType<T>,
    detail: boolean,
    options?: CatalogOptions,
  ): Promise<CatalogResult<T | null>> {
    const url = base + path;
    const headers = new Headers(auth);
    if (options?.etag) headers.set('If-None-Match', options.etag);
    for (let attempt = 0; ; attempt++) {
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        const response = await request(url, {
          headers,
          signal,
          credentials: 'omit',
          // Workers supports manual redirects. Never forward catalog keys to another URL.
          redirect: 'manual',
        });
        const { status } = response;
        const etag = response.headers.get('etag');
        if (status === 304 && options?.etag)
          return { notModified: true, etag: etag ?? options.etag };
        if (status === 404 && detail) return { notModified: false, etag: null, data: null };
        if (status !== 200)
          throw new BonafideCatalogError(
            status,
            url,
            status >= 500 && status < 600,
            `HTTP ${status}`,
          );
        const body = await response.text();
        try {
          return { notModified: false, etag, data: schema.parse(JSON.parse(body)) };
        } catch (cause) {
          throw new BonafideCatalogError(status, url, false, 'Invalid catalog response', { cause });
        }
      } catch (cause) {
        const error =
          cause instanceof BonafideCatalogError
            ? cause
            : new BonafideCatalogError(
                null,
                url,
                true,
                signal.aborted ? 'Timeout' : 'Network failure',
                { cause },
              );
        if (!error.retryable || attempt >= retries) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
      }
    }
  }

  // Only conditional reads return the envelope and can receive a 304.
  async function resource<T>(
    path: string,
    schema: z.ZodType<T>,
    detail: boolean,
    options?: CatalogOptions,
  ) {
    const result = await read(path, schema, detail, options);
    return options || result.notModified ? result : result.data;
  }
  const clubs = z.array(clubSchema);
  const events = z.array(eventSchema);
  const products = z.array(listedProductSchema);
  const collections = z.array(collectionSummarySchema);
  return {
    listClubs(options?: CatalogOptions) {
      return resource('/clubs', clubs, false, options);
    },
    getClub(slug: string, options?: CatalogOptions) {
      return resource(`/clubs/${slugPath(slug)}`, clubSchema, true, options);
    },
    listEvents(options?: CatalogOptions) {
      return resource('/events', events, false, options);
    },
    getEvent(idOrSlug: string, options?: CatalogOptions) {
      return resource(`/events/${slugPath(idOrSlug)}`, eventSchema, true, options);
    },
    listProducts(options?: CatalogOptions) {
      return resource('/products', products, false, options);
    },
    getProduct(slug: string, options?: CatalogOptions) {
      return resource(`/products/${slugPath(slug)}`, productDetailSchema, true, options);
    },
    listCollections(options?: CatalogOptions) {
      return resource('/collections', collections, false, options);
    },
    getCollection(slug: string, options?: CatalogOptions) {
      return resource(`/collections/${slugPath(slug)}`, collectionDetailSchema, true, options);
    },
  };
}

type Vintage = { vintage: number | null; vintageKind?: VintageKind | null | undefined };
export function formatWineVintage({ vintage, vintageKind }: Vintage): string {
  return vintageKind === 'non_vintage' ? 'Non-vintage' : vintage == null ? '' : String(vintage);
}
export function getWineDisplayName({
  category,
  wineName,
  name,
  vintage,
  vintageKind,
}: Vintage &
  Pick<PublicProduct, 'category' | 'name'> & { wineName?: string | null | undefined }): string {
  if (category !== 'wine') return name;
  const canonical = wineName?.trim();
  if (canonical) return canonical;
  const full = name.trim();
  if (vintageKind === 'non_vintage' || vintage == null) return full;
  const [first] = full.split(/\s+/, 1);
  return first === String(vintage) ? full.slice(first.length).trim() || full : full;
}
