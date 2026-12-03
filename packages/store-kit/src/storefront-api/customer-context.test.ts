import { describe, expect, it, vi } from 'vitest';
import {
  createCustomerContextClient,
  parseAvailabilityResponse,
  parseMembershipsResponse,
  parsePricingPreviewResponse,
  parsePurchaseContextResponse,
} from './customer-context';
import { isRecognizedMembership, membershipStatusOf } from './membership-status';
import { markPageSignedOut, resetPageSignOutForTests } from './page-sign-out';

const CONFIG = { baseUrl: 'https://api.example.com/public/v1/', publishableKey: 'pk_test' };

describe('parsePricingPreviewResponse', () => {
  it('normalizes pricing entries', () => {
    const result = parsePricingPreviewResponse({
      pricing: [
        {
          variationId: 'var_bottle',
          retailPrice: 5200,
          customerPrice: 4160,
          savings: { amount: 1040, basisPoints: 2000 },
          appliedPromotions: [
            { id: 'promo_member', name: 'Allocation Member Discount', description: '20% off' },
          ],
        },
      ],
    });

    expect(result).toEqual([
      {
        variationId: 'var_bottle',
        retailPrice: 5200,
        customerPrice: 4160,
        savings: { amount: 1040, basisPoints: 2000 },
        appliedPromotions: [
          { id: 'promo_member', name: 'Allocation Member Discount', description: '20% off' },
        ],
      },
    ]);
  });

  it('returns null on a malformed body', () => {
    expect(parsePricingPreviewResponse({ pricing: [{ variationId: '' }] })).toBeNull();
    expect(parsePricingPreviewResponse(null)).toBeNull();
  });
});

describe('parseAvailabilityResponse', () => {
  it('keeps the wire status, so sold_out stays distinguishable from restricted', () => {
    const entry = (productVariationId: string, status: string) => ({
      productVariationId,
      status,
      canAddToCart: false,
      canAddToWishlist: false,
      quantityLimit: null,
    });
    const result = parseAvailabilityResponse({
      availability: [entry('a', 'sold_out'), entry('b', 'restricted')],
    });

    expect(result?.map((e) => [e.productVariationId, e.permission, e.status])).toEqual([
      ['a', 'unavailable', 'sold_out'],
      ['b', 'unavailable', 'restricted'],
    ]);
  });

  it('translates the wire status into the panel domain model and leaves out the grant', () => {
    const result = parseAvailabilityResponse({
      availability: [
        {
          productVariationId: 'var_bottle',
          status: 'available',
          canAddToCart: true,
          canAddToWishlist: false,
          // `basis` is part of the live contract and is dropped at this boundary.
          quantityLimit: { limit: 6, redeemed: 6, available: 0, basis: 'per_customer' },
          grant: { name: '2022 release', endsAt: null },
        },
      ],
    });

    expect(result).toEqual([
      {
        productVariationId: 'var_bottle',
        permission: 'purchase',
        status: 'available',
        canAddToCart: true,
        canAddToWishlist: false,
        quantityLimit: { limit: 6, redeemed: 6, available: 0 },
      },
    ]);
  });

  it('maps every availability status onto a purchase permission', () => {
    const permissionFor = (status: string) =>
      parseAvailabilityResponse({
        availability: [
          {
            productVariationId: 'var_bottle',
            status,
            canAddToCart: false,
            canAddToWishlist: false,
            quantityLimit: null,
          },
        ],
      })?.[0]?.permission;

    expect(permissionFor('available')).toBe('purchase');
    expect(permissionFor('by_request')).toBe('wishlist');
    expect(permissionFor('restricted')).toBe('unavailable');
    expect(permissionFor('sold_out')).toBe('unavailable');
  });

  it('reads an entry whether the store sends a grant or not', () => {
    const entry = {
      productVariationId: 'var_bottle',
      status: 'restricted',
      canAddToCart: false,
      canAddToWishlist: false,
      quantityLimit: null,
    };
    const result = parseAvailabilityResponse({
      availability: [entry, { ...entry, grant: null }, { ...entry, grant: { name: 'offer' } }],
    });

    expect(result).toHaveLength(3);
    for (const availability of result ?? []) {
      expect(availability).not.toHaveProperty('grant');
      expect(availability).not.toHaveProperty('grantContext');
    }
  });

  it('returns null on an unknown status', () => {
    expect(
      parseAvailabilityResponse({
        availability: [
          {
            productVariationId: 'var_bottle',
            status: 'on_backorder',
            canAddToCart: false,
            canAddToWishlist: false,
            quantityLimit: null,
          },
        ],
      }),
    ).toBeNull();
  });
});

describe('parseMembershipsResponse', () => {
  it('normalizes memberships', () => {
    const result = parseMembershipsResponse({
      memberships: [
        { id: 'wcm_abc', clubId: 'club_123', clubName: '2022 Allocation', status: 'active' },
      ],
    });

    expect(result).toEqual([
      { id: 'wcm_abc', clubId: 'club_123', clubName: '2022 Allocation', status: 'active' },
    ]);
  });

  it("reads the platform's statuses, and an older build's, as themselves", () => {
    const statuses = ['active', 'skipping_release', 'on_hold', 'paused', 'hold_manual'];
    const result = parseMembershipsResponse({
      memberships: statuses.map((status) => ({
        id: `wcm_${status}`,
        clubId: 'club_123',
        clubName: 'Club',
        status,
      })),
    });

    expect(result?.map((membership) => membership.status)).toEqual(statuses);
    expect(result?.some((membership) => 'platformStatus' in membership)).toBe(false);
  });

  it('reads a status it does not know as unrecognized, keeping the rest of the read', () => {
    expect(
      parseMembershipsResponse({
        memberships: [
          { id: 'wcm_abc', clubId: 'club_123', clubName: 'Club', status: 'cancelled' },
          { id: 'wcm_def', clubId: 'club_456', clubName: 'Allocation', status: 'active' },
        ],
      }),
    ).toEqual([
      {
        id: 'wcm_abc',
        clubId: 'club_123',
        clubName: 'Club',
        status: 'unrecognized',
        platformStatus: 'cancelled',
      },
      { id: 'wcm_def', clubId: 'club_456', clubName: 'Allocation', status: 'active' },
    ]);
  });

  it('leaves out only a membership it cannot read, keeping the others', () => {
    expect(
      parseMembershipsResponse({
        memberships: [
          { id: 'wcm_abc', clubId: 'club_123', clubName: 'Club' },
          { id: 'wcm_def', clubId: 'club_456', clubName: '', status: 'active' },
          { id: '', clubId: 'club_789', clubName: 'Club', status: 'active' },
          'wcm_ghi',
          { id: 'wcm_jkl', clubId: 'club_000', clubName: 'Library', status: 'on_hold' },
        ],
      }),
    ).toEqual([{ id: 'wcm_jkl', clubId: 'club_000', clubName: 'Library', status: 'on_hold' }]);
  });

  it('still refuses a body with no memberships list', () => {
    expect(parseMembershipsResponse({ memberships: 'none' })).toBeNull();
    expect(parseMembershipsResponse({})).toBeNull();
  });
});

describe('membershipStatusOf / isRecognizedMembership', () => {
  it('never guesses an unknown status into a known one', () => {
    expect(membershipStatusOf('skipping_release')).toEqual({ status: 'skipping_release' });
    expect(membershipStatusOf('ACTIVE')).toEqual({
      status: 'unrecognized',
      platformStatus: 'ACTIVE',
    });
  });

  it('makes every membership it recognizes a member, and none it does not', () => {
    for (const status of [
      'active',
      'skipping_release',
      'on_hold',
      'paused',
      'hold_manual',
    ] as const) {
      expect(isRecognizedMembership({ status })).toBe(true);
    }
    expect(isRecognizedMembership({ status: 'unrecognized' })).toBe(false);
  });
});

describe('parsePurchaseContextResponse', () => {
  it('normalizes pricing, availability, and memberships from the combined response', () => {
    const result = parsePurchaseContextResponse({
      pricing: [
        {
          variationId: 'var_bottle',
          retailPrice: 5200,
          customerPrice: 4160,
          savings: { amount: 1040, basisPoints: 2000 },
          appliedPromotions: [
            { id: 'promo_member', name: 'Allocation Member Discount', description: '20% off' },
          ],
        },
      ],
      availability: [
        {
          productVariationId: 'var_bottle',
          status: 'available',
          canAddToCart: true,
          canAddToWishlist: false,
          quantityLimit: { limit: 6, redeemed: 1, available: 5, basis: 'per_customer' },
          grant: { name: '2022 release', endsAt: null },
        },
      ],
      memberships: [
        { id: 'wcm_abc', clubId: 'club_123', clubName: '2022 Allocation', status: 'active' },
      ],
    });

    expect(result).toEqual({
      pricing: [
        {
          variationId: 'var_bottle',
          retailPrice: 5200,
          customerPrice: 4160,
          savings: { amount: 1040, basisPoints: 2000 },
          appliedPromotions: [
            { id: 'promo_member', name: 'Allocation Member Discount', description: '20% off' },
          ],
        },
      ],
      availability: [
        {
          productVariationId: 'var_bottle',
          permission: 'purchase',
          status: 'available',
          canAddToCart: true,
          canAddToWishlist: false,
          quantityLimit: { limit: 6, redeemed: 1, available: 5 },
        },
      ],
      memberships: [
        { id: 'wcm_abc', clubId: 'club_123', clubName: '2022 Allocation', status: 'active' },
      ],
    });
  });

  it('prices a member with a skipping, an on-hold and an unknown membership', () => {
    const result = parsePurchaseContextResponse({
      pricing: [
        {
          variationId: 'var_bottle',
          retailPrice: 5200,
          customerPrice: 4160,
          savings: { amount: 1040, basisPoints: 2000 },
          appliedPromotions: [
            { id: 'promo_member', name: 'Club Member Discount', description: '20% off' },
          ],
        },
      ],
      availability: [
        {
          productVariationId: 'var_bottle',
          status: 'available',
          canAddToCart: true,
          canAddToWishlist: false,
          quantityLimit: null,
          grant: null,
        },
      ],
      memberships: [
        { id: 'wcm_1', clubId: 'club_1', clubName: 'Red Club', status: 'skipping_release' },
        { id: 'wcm_2', clubId: 'club_2', clubName: 'White Club', status: 'on_hold' },
        { id: 'wcm_3', clubId: 'club_3', clubName: 'Library', status: 'lapsed' },
        // One the kit cannot read is left out; it does not fail the read.
        { id: 'wcm_4', clubId: 'club_4', clubName: '', status: 'active' },
      ],
    });

    expect(result?.pricing).toEqual([
      expect.objectContaining({ variationId: 'var_bottle', customerPrice: 4160 }),
    ]);
    expect(result?.availability).toEqual([
      expect.objectContaining({ productVariationId: 'var_bottle', permission: 'purchase' }),
    ]);
    expect(result?.memberships).toEqual([
      { id: 'wcm_1', clubId: 'club_1', clubName: 'Red Club', status: 'skipping_release' },
      { id: 'wcm_2', clubId: 'club_2', clubName: 'White Club', status: 'on_hold' },
      {
        id: 'wcm_3',
        clubId: 'club_3',
        clubName: 'Library',
        status: 'unrecognized',
        platformStatus: 'lapsed',
      },
    ]);
  });

  it('returns null when any combined block is malformed', () => {
    expect(
      parsePurchaseContextResponse({ pricing: [], availability: [], memberships: [] }),
    ).toEqual({
      pricing: [],
      availability: [],
      memberships: [],
    });
    expect(
      parsePurchaseContextResponse({
        pricing: [],
        availability: [{ productVariationId: 'var_bottle', status: 'unknown' }],
        memberships: [],
      }),
    ).toBeNull();
  });
});

describe('createCustomerContextClient', () => {
  it('sends credentialed POSTs with the publishable key', async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ pricing: [] }), { status: 200 }),
    ) as unknown as typeof fetch;
    const client = createCustomerContextClient(CONFIG, { fetcher });

    await client.fetchPricingPreview(['var_bottle']);

    const [url, init] = (fetcher as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.example.com/public/v1/pricing/preview');
    expect(init.credentials).toBe('include');
    expect(init.method).toBe('POST');
    expect((init.headers as Headers).get('X-Publishable-Key')).toBe('pk_test');
    expect(JSON.parse(init.body as string)).toEqual({ variationIds: ['var_bottle'] });
  });

  it('reads entitlement availability from POST /availability/customer', async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ availability: [] }), { status: 200 }),
    ) as unknown as typeof fetch;
    const client = createCustomerContextClient(CONFIG, { fetcher });

    await client.fetchEntitlementAvailability(['var_bottle']);

    const [url, init] = (fetcher as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.example.com/public/v1/availability/customer');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ variationIds: ['var_bottle'] });
  });

  it('degrades to null on network failure', async () => {
    const fetcher = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const client = createCustomerContextClient(CONFIG, { fetcher });

    expect(await client.fetchMemberships()).toBeNull();
  });

  it('degrades to null on a non-2xx response', async () => {
    const fetcher = vi.fn(
      async () => new Response('{}', { status: 500 }),
    ) as unknown as typeof fetch;
    const client = createCustomerContextClient(CONFIG, { fetcher });

    expect(await client.fetchEntitlementAvailability(['var_bottle'])).toBeNull();
  });

  it('reads combined customer context from POST /purchase-context', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ pricing: [], availability: [], memberships: [] }), {
          status: 200,
        }),
    ) as unknown as typeof fetch;
    const client = createCustomerContextClient(CONFIG, { fetcher });

    expect(await client.fetchPurchaseContext(['var_bottle'])).toEqual({
      pricing: [],
      availability: [],
      memberships: [],
    });

    const [url, init] = (fetcher as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.example.com/public/v1/purchase-context');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(JSON.parse(init.body as string)).toEqual({ variationIds: ['var_bottle'] });
  });

  it('asks as an anonymous visitor when told to: credentials omit reaches fetch', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ pricing: [], availability: [], memberships: [] }), {
          status: 200,
        }),
    ) as unknown as typeof fetch;
    const client = createCustomerContextClient(CONFIG, { fetcher, credentials: 'omit' });

    await client.fetchPurchaseContext(['var_bottle']);

    const [, init] = (fetcher as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(init.credentials).toBe('omit');
  });

  it('skips the request entirely for an empty id list', async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    const client = createCustomerContextClient(CONFIG, { fetcher });

    expect(await client.fetchPricingPreview([])).toEqual([]);
    expect(await client.fetchPurchaseContext([])).toEqual({
      availability: [],
      memberships: [],
      pricing: [],
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('sends nothing once the page has signed out: every read is null', async () => {
    const fetcher = vi.fn(async () => new Response('{}', { status: 200 }));
    const client = createCustomerContextClient(CONFIG, { fetcher: fetcher as typeof fetch });
    markPageSignedOut();
    try {
      expect(await client.fetchPurchaseContext(['var_a'])).toBeNull();
      expect(await client.fetchPricingPreview(['var_a'])).toBeNull();
      expect(await client.fetchEntitlementAvailability(['var_a'])).toBeNull();
      expect(await client.fetchMemberships()).toBeNull();
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      resetPageSignOutForTests();
    }
  });
});
