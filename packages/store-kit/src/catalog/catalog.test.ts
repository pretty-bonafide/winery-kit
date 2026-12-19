// @vitest-environment node
import { expect, expectTypeOf, it, vi } from 'vitest';
import {
  BonafideCatalogError,
  createCatalogReader,
  formatWineVintage,
  getWineDisplayName,
  type PublicProduct,
} from './index.js';

const baseUrl = 'https://store.example/api/public/v1';
const config = { baseUrl: `${baseUrl}/`, publishableKey: 'pk', origin: 'https://wine.example' };
const variation = {
  id: 'v',
  price: 2400,
  sku: null,
  isDefault: true,
  unitName: '750ml',
  volumeMl: 750,
  title: null,
  compareAtPrice: null,
  optionValues: [],
  derivedTitle: null,
};
const common = {
  id: 'p',
  slug: 'syrah',
  name: '2022 Syrah',
  vintage: 2022,
  category: 'wine',
  subcategory: 'red',
  varietal: 'Syrah',
  varietals: ['Syrah'],
  ava: null,
  vineyard: null,
  abv: 1400,
  ph: null,
  residualSugar: null,
  casesProduced: null,
  awards: [],
  shortDescription: null,
  description: null,
  descriptionHtml: null,
  tastingNotesHtml: null,
  fermentationNotesHtml: null,
  foodPairings: [],
  galleryImages: [],
  listingVisibility: 'listed',
  defaultVariation: variation,
  variations: [variation],
  options: [],
  supportedFulfillmentModes: ['SHIPPING'],
} as const;
const product = { ...common, issues: 'none', kind: null };
const collection = { id: 'c', slug: 'home', name: 'Home', revision: 3 };
function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  return { fetch, reader: createCatalogReader({ ...config, fetch }) };
}

it('reads both product shapes with site config only', async () => {
  const { fetch, reader } = setup();
  const detail = {
    ...common,
    purchase: { kind: 'product' },
    wineName: 'Syrah',
    vintageKind: 'year',
  };
  fetch
    .mockResolvedValueOnce(Response.json([{ ...product, shortName: 'ignored' }]))
    .mockResolvedValueOnce(Response.json(detail));
  expectTypeOf<'shortName' extends keyof PublicProduct ? true : false>().toEqualTypeOf<false>();
  expect(await reader.listProducts()).toEqual([product]);
  expect(await reader.getProduct('syrah')).toEqual(detail);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `${baseUrl}/products`,
    `${baseUrl}/products/syrah`,
  ]);
  const init = fetch.mock.calls[0][1];
  expect(init?.redirect).toBe('manual');
  expect(init?.credentials).toBe('omit');
  expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
    'x-publishable-key': 'pk',
    origin: config.origin,
  });
});
it('preserves unlisted collection members and order with server auth', async () => {
  const { fetch } = setup();
  const reader = createCatalogReader({ fetch, baseUrl, secretKey: 'sk' });
  const summary = { ...collection, productCount: 2 };
  const products = [
    { ...product, id: 'u', slug: 'library', listingVisibility: 'unlisted' },
    product,
  ];
  fetch
    .mockResolvedValueOnce(Response.json([summary]))
    .mockResolvedValueOnce(Response.json({ ...collection, products }));
  expect(await reader.listCollections()).toEqual([summary]);
  expect(await reader.getCollection('home')).toEqual({ ...summary, products });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `${baseUrl}/collections`,
    `${baseUrl}/collections/home`,
  ]);
  expect(Object.fromEntries(new Headers(fetch.mock.calls[1][1]?.headers))).toEqual({
    authorization: 'Bearer sk',
  });
});
it('returns null only on detail 404', async () => {
  const { fetch, reader } = setup();
  fetch.mockImplementation(async () => new Response(null, { status: 404 }));
  expect(await reader.getProduct('missing')).toBeNull();
  expect(await reader.getCollection('missing')).toBeNull();
  await expect(reader.listProducts()).rejects.toMatchObject({ status: 404, retryable: false });
  expect(fetch).toHaveBeenCalledTimes(3);
});
it('round trips validators without parsing 304', async () => {
  const { fetch, reader } = setup();
  const etag = 'W/"catalog"';
  fetch
    .mockResolvedValueOnce(Response.json([product], { headers: { etag } }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }));
  const first = await reader.listProducts({ etag: null });
  expect(first).toEqual({ notModified: false, etag, data: [product] });
  expect(await reader.listProducts({ etag: first.etag })).toEqual({ notModified: true, etag });
  expect(new Headers(fetch.mock.calls[1][1]?.headers).get('if-none-match')).toBe(etag);
});
it('recovers after transient failures', async () => {
  const { fetch, reader } = setup();
  fetch
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(Response.json([]));
  expect(await reader.listCollections()).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(3);
});
it.each([302, 401, 403, 429, 503])('bounds retries for HTTP %s', async (status) => {
  const { fetch } = setup();
  fetch.mockImplementation(async () => new Response(null, { status }));
  const reader = createCatalogReader({ ...config, fetch, retries: 1 });
  await expect(reader.listProducts()).rejects.toMatchObject({
    name: 'BonafideCatalogError',
    status,
    url: `${baseUrl}/products`,
    retryable: status === 503,
  });
  expect(fetch).toHaveBeenCalledTimes(status === 503 ? 2 : 1);
});
it('times out and aborts the request', async () => {
  const { fetch } = setup();
  fetch.mockImplementation(
    (_, init) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
      ),
  );
  await expect(
    createCatalogReader({ ...config, fetch, timeoutMs: 5, retries: 0 }).listProducts(),
  ).rejects.toThrow(/Timeout/);
});
it('rejects incomplete data without retries', async () => {
  const { fetch, reader } = setup();
  fetch.mockResolvedValueOnce(Response.json([product, {}]));
  await expect(reader.listProducts()).rejects.toBeInstanceOf(BonafideCatalogError);
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('uses the explicit wine name or removes only an exact year token', () => {
  expect(getWineDisplayName(common)).toBe('Syrah');
  expect(getWineDisplayName({ ...common, wineName: ' Reserve ' })).toBe('Reserve');
  expect(getWineDisplayName({ ...common, wineName: '  ', name: '2022   Syrah' })).toBe('Syrah');
  for (const name of ['2021 Syrah', '20220 Syrah', '2022', 'Cuvée 2022'])
    expect(getWineDisplayName({ ...common, name })).toBe(name);
  expect(formatWineVintage(common)).toBe('2022');
  expect(formatWineVintage({ ...common, vintageKind: 'year' })).toBe('2022');
  expect(formatWineVintage({ vintage: null })).toBe('');
  expect(formatWineVintage({ ...common, vintageKind: 'non_vintage' })).toBe('Non-vintage');
});

it('keeps the leading year on non-wine products', () => {
  const name = '2022 Harvest Shirt';
  expect(getWineDisplayName({ ...common, category: 'merchandise', name })).toBe(name);
});
