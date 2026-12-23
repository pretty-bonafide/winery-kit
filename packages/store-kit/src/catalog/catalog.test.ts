// @vitest-environment node
import { expect, expectTypeOf, it, vi } from 'vitest';
import EVENT from '../events/__fixtures__/event.json';
import {
  BonafideCatalogError,
  createCatalogReader,
  formatWineVintage,
  getWineDisplayName,
  type PublicClub,
  type PublicEvent,
  type PublicProduct,
  type VintageKind,
  vintageKindSchema,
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
const legacy = { ...common, issues: 'none', kind: null };
const product = { ...legacy, wineName: null, vintageKind: null };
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
    .mockResolvedValueOnce(Response.json([{ ...legacy, shortName: 'ignored' }]))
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
it('normalizes missing wine fields on detail and preserves explicit nulls on lists', async () => {
  expectTypeOf<PublicProduct['wineName']>().toEqualTypeOf<string | null>();
  expectTypeOf<PublicProduct['vintageKind']>().toEqualTypeOf<VintageKind | null>();
  expectTypeOf<VintageKind>().toEqualTypeOf<'year' | 'non_vintage'>();
  expect(vintageKindSchema.safeParse('unknown').success).toBe(false);
  const { fetch, reader } = setup();
  const detail = { ...common, purchase: { kind: 'product' } };
  const products = [
    product,
    { ...product, name: 'Mixed Pack', vintage: null, kind: 'fixed' },
    { ...product, name: 'Build a Case', vintage: null, kind: 'configurable' },
    { ...product, name: 'Shirt', vintage: null, category: 'merchandise' },
  ];
  fetch.mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(Response.json(products));
  expect(await reader.getProduct('syrah')).toEqual({
    ...detail,
    wineName: null,
    vintageKind: null,
  });
  const listed = await reader.listProducts();
  expect(listed).toEqual(products);
  expect(listed.map(getWineDisplayName)).toEqual(['Syrah', 'Mixed Pack', 'Build a Case', 'Shirt']);
  expect(listed.map(formatWineVintage)).toEqual(['2022', '', '', '']);
});

it('reads year, non-vintage and legacy wines together in a collection', async () => {
  const { fetch, reader } = setup();
  const year = { ...product, wineName: 'Estate Syrah', vintageKind: 'year' };
  const brut = {
    ...product,
    name: 'Brut Reserve',
    wineName: 'Brut Reserve',
    vintage: null,
    vintageKind: 'non_vintage',
  };
  fetch.mockResolvedValueOnce(Response.json({ ...collection, products: [year, brut, legacy] }));
  const result = await reader.getCollection('home');
  expect(result?.products).toEqual([year, brut, product]);
  expect(result?.products.map(getWineDisplayName)).toEqual([
    'Estate Syrah',
    'Brut Reserve',
    'Syrah',
  ]);
  expect(result?.products.map(formatWineVintage)).toEqual(['2022', 'Non-vintage', '2022']);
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

const club: PublicClub = {
  id: '1',
  name: 'Estate',
  slug: 'estate',
  description: 'Estate wines',
  clubType: 'traditional',
  bottleCount: 6,
  releaseCadence: 'twice_yearly',
  estimatedReleasePrice: 32000,
  benefitLines: [{ title: 'Free tastings', description: null }],
  membershipTerms: 'One year',
  membershipTermsHtml: '<p>One year</p>',
  customerCanEnroll: true,
  customerCanSkip: false,
};

it('keeps invitation-only clubs and nullable fields in storefront order', async () => {
  const { fetch, reader } = setup();
  const clubs = [
    club,
    {
      ...club,
      id: '2',
      name: 'Reserve',
      slug: 'reserve',
      clubType: 'allocation',
      description: null,
      bottleCount: null,
      releaseCadence: null,
      estimatedReleasePrice: null,
      benefitLines: [],
      membershipTerms: null,
      membershipTermsHtml: null,
      customerCanEnroll: false,
      customerCanSkip: true,
    },
  ];
  fetch.mockResolvedValueOnce(Response.json(clubs));
  expect(await reader.listClubs()).toEqual(clubs);
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe(`${baseUrl}/clubs`);
  expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
    'x-publishable-key': 'pk',
    origin: config.origin,
  });
});

it('encodes the club slug as one path segment and returns null on detail 404', async () => {
  const { fetch, reader } = setup();
  fetch
    .mockResolvedValueOnce(Response.json(club))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  expect(await reader.getClub('A/B #1')).toEqual(club);
  expect(fetch.mock.calls[0][0]).toBe(`${baseUrl}/clubs/A%2FB%20%231`);
  expect(await reader.getClub('missing')).toBeNull();
});

it.each(['list', 'detail'])('revalidates club %s reads', async (kind) => {
  const { fetch, reader } = setup();
  const etag = '"clubs"';
  const data = kind === 'list' ? [club] : club;
  const read = (etag: string | null) =>
    kind === 'list' ? reader.listClubs({ etag }) : reader.getClub(club.slug, { etag });
  fetch
    .mockResolvedValueOnce(Response.json(data, { headers: { etag } }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }));
  const first = await read(null);
  expect(first).toEqual({ notModified: false, etag, data });
  expect(await read(first.etag)).toEqual({ notModified: true, etag });
  expect(new Headers(fetch.mock.calls[1][1]?.headers).get('if-none-match')).toBe(etag);
});

it('accepts an empty club list after network and server retries', async () => {
  const { fetch, reader } = setup();
  fetch
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(Response.json([]));
  expect(await reader.listClubs()).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it.each([
  302, 404, 200,
])('rejects club list HTTP %s with an invalid body without retrying', async (status) => {
  const { fetch, reader } = setup();
  fetch.mockResolvedValueOnce(new Response('invalid', { status }));
  await expect(reader.listClubs()).rejects.toMatchObject({
    name: 'BonafideCatalogError',
    status,
    retryable: false,
  });
  expect(fetch.mock.calls[0][1]?.redirect).toBe('manual');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([403, 503])('bounds club detail retries for HTTP %s', async (status) => {
  const { fetch } = setup();
  const reader = createCatalogReader({ ...config, fetch, retries: 1 });
  fetch.mockImplementation(async () => new Response(null, { status }));
  await expect(reader.getClub(club.slug)).rejects.toMatchObject({
    name: 'BonafideCatalogError',
    status,
    retryable: status === 503,
  });
  expect(fetch).toHaveBeenCalledTimes(status === 503 ? 2 : 1);
});

it.each([
  { membershipTerms: undefined },
  { benefitLines: [{ title: 'Tastings' }] },
  { clubType: 'unknown' },
  { releaseCadence: 'weekly' },
  { estimatedReleasePrice: 1.5 },
])('rejects invalid club fields %j', async (fields) => {
  const { fetch, reader } = setup();
  fetch.mockResolvedValueOnce(Response.json({ ...club, ...fields }));
  await expect(reader.getClub(club.slug)).rejects.toBeInstanceOf(BonafideCatalogError);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('lists events and reads one by ID or slug', async () => {
  const { fetch, reader } = setup();
  fetch.mockImplementation(async (url) =>
    Response.json(String(url).endsWith('/events') ? [{ ...EVENT, later: 'ignored' }] : EVENT),
  );
  expect(await reader.listEvents()).toEqual([EVENT]);
  expect(await reader.getEvent(EVENT.id)).toEqual(EVENT);
  expect(await reader.getEvent('dîner/été')).toEqual(EVENT);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `${baseUrl}/events`,
    `${baseUrl}/events/${EVENT.id}`,
    `${baseUrl}/events/d%C3%AEner%2F%C3%A9t%C3%A9`,
  ]);
  expectTypeOf(await reader.listEvents()).toEqualTypeOf<PublicEvent[]>();
});

it('answers null for an event the store does not publish, and an empty list', async () => {
  const { fetch, reader } = setup();
  fetch
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json([]));
  expect(await reader.getEvent('draft')).toBeNull();
  expect(await reader.listEvents()).toEqual([]);
});

it.each([
  { startsAt: 'May 16' },
  { timezone: 'Pacific/Paso_Robles' },
  { salesWindow: { kind: 'open' } },
  { seatAvailability: { kind: 'low', remaining: 11 } },
  { seatAvailability: { kind: 'low', remaining: 0 } },
  { ticketClasses: [] },
  { ticketClasses: [{ ...EVENT.ticketClasses[0], price: -12500 }] },
  { ticketClasses: [{ ...EVENT.ticketClasses[0], price: 125.5 }] },
  { ticketClasses: [{ ...EVENT.ticketClasses[0], seatsPerUnit: 0 }] },
  { ticketClasses: [{ ...EVENT.ticketClasses[0], seatsPerUnit: 1.5 }] },
])('fails the build on an event with %j', async (fields) => {
  const { fetch, reader } = setup();
  fetch.mockResolvedValueOnce(Response.json([EVENT, { ...EVENT, ...fields }]));
  await expect(reader.listEvents()).rejects.toBeInstanceOf(BonafideCatalogError);
  expect(fetch).toHaveBeenCalledTimes(1);
});
