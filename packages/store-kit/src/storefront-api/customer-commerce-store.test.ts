import { afterEach, describe, expect, it, vi } from 'vitest';

const CONFIG = { baseUrl: 'https://api.example.com/public/v1/', publishableKey: 'pk_test' };

async function loadStore() {
  vi.resetModules();
  return import('./customer-commerce-store');
}

function purchaseContextResponse() {
  return {
    pricing: [
      {
        variationId: 'var_a',
        retailPrice: 5200,
        customerPrice: 4160,
        savings: { amount: 1040, basisPoints: 2000 },
        appliedPromotions: [],
      },
    ],
    availability: [
      {
        productVariationId: 'var_a',
        status: 'available',
        canAddToCart: true,
        canAddToWishlist: false,
        quantityLimit: { limit: 6, redeemed: 1, available: 5, basis: 'per_customer' },
      },
    ],
    memberships: [{ id: 'mem_1', clubId: 'club_1', clubName: 'Allocation', status: 'active' }],
  };
}

afterEach(() => {
  vi.doUnmock('./customer-context');
  vi.unstubAllGlobals();
});

describe('customerCommerceStore', () => {
  it('batches customer commerce reads for the configured variation ids', async () => {
    const fetcher = vi.fn(async () => {
      return new Response(JSON.stringify(purchaseContextResponse()), { status: 200 });
    }) as unknown as typeof fetch;
    vi.stubGlobal('fetch', fetcher);
    const { customerCommerceStore } = await loadStore();

    customerCommerceStore.configure({
      storefrontApi: CONFIG,
      variationIds: ['var_b', 'var_a', 'var_a'],
    });
    await customerCommerceStore.refresh();

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = (fetcher as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.example.com/public/v1/purchase-context');
    expect(JSON.parse(init.body as string)).toEqual({ variationIds: ['var_a', 'var_b'] });
    expect(customerCommerceStore.getSnapshot()).toMatchObject({
      availability: [
        {
          canAddToCart: true,
          permission: 'purchase',
          productVariationId: 'var_a',
        },
      ],
      error: null,
      isConfigured: true,
      isLoading: false,
      memberships: [{ clubName: 'Allocation' }],
      pricing: [{ variationId: 'var_a', customerPrice: 4160 }],
      variationIds: ['var_a', 'var_b'],
    });
  });

  it('does not fetch without storefront API configuration', async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    vi.stubGlobal('fetch', fetcher);
    const { customerCommerceStore } = await loadStore();

    customerCommerceStore.configure({ variationIds: ['var_a'] });
    await customerCommerceStore.refresh();

    expect(fetcher).not.toHaveBeenCalled();
    expect(customerCommerceStore.getSnapshot()).toMatchObject({
      availability: null,
      isConfigured: true,
      isLoading: false,
      memberships: null,
      pricing: null,
      variationIds: ['var_a'],
    });
  });

  it('does not refetch when the effective configuration is unchanged', async () => {
    const fetcher = vi.fn(async () => {
      return new Response(JSON.stringify(purchaseContextResponse()), { status: 200 });
    }) as unknown as typeof fetch;
    vi.stubGlobal('fetch', fetcher);
    const { customerCommerceStore } = await loadStore();

    customerCommerceStore.configure({ storefrontApi: CONFIG, variationIds: ['var_b', 'var_a'] });
    await customerCommerceStore.refresh();
    customerCommerceStore.configure({ storefrontApi: CONFIG, variationIds: ['var_a', 'var_b'] });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('once the page has signed out: a read in flight is not applied, and nothing more is read', async () => {
    let answer: (response: Response) => void = () => undefined;
    const fetcher = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    ) as unknown as typeof fetch;
    vi.stubGlobal('fetch', fetcher);
    const { customerCommerceStore } = await loadStore();
    // The same module instance the freshly loaded store reads.
    const { markPageSignedOut } = await import('./page-sign-out');

    customerCommerceStore.configure({ storefrontApi: CONFIG, variationIds: ['var_a'] });
    expect(fetcher).toHaveBeenCalledTimes(1);
    markPageSignedOut();
    const during = customerCommerceStore.getSnapshot();
    expect(during.isLoading).toBe(false);

    answer(new Response(JSON.stringify(purchaseContextResponse()), { status: 200 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(customerCommerceStore.getSnapshot()).toBe(during);

    // New cards on the page, and an explicit refresh: nothing is asked.
    customerCommerceStore.configure({ storefrontApi: CONFIG, variationIds: ['var_b'] });
    await customerCommerceStore.refresh();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(customerCommerceStore.getSnapshot()).toBe(during);
  });

  it('once the page has signed out: a read that fails late publishes nothing', async () => {
    let fail: (error: Error) => void = () => undefined;
    // The real client answers a failed request with null; this one rejects.
    vi.doMock('./customer-context', () => ({
      createCustomerContextClient: () => ({
        fetchPurchaseContext: () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      }),
    }));
    const { customerCommerceStore } = await loadStore();
    const { markPageSignedOut } = await import('./page-sign-out');
    customerCommerceStore.configure({ storefrontApi: CONFIG, variationIds: ['var_a'] });
    const reading = customerCommerceStore.refresh();
    markPageSignedOut();
    const listener = vi.fn();
    customerCommerceStore.subscribe(listener);

    fail(new Error('offline'));
    await reading;

    expect(listener).not.toHaveBeenCalled();
    expect(customerCommerceStore.getSnapshot().error).toBeNull();
  });

  it('forgets the customer’s prices, availability and memberships at the sign-out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(purchaseContextResponse()), { status: 200 })),
    );
    const { customerCommerceStore } = await loadStore();
    const { markPageSignedOut } = await import('./page-sign-out');
    customerCommerceStore.configure({ storefrontApi: CONFIG, variationIds: ['var_a'] });
    await customerCommerceStore.refresh();
    expect(customerCommerceStore.getSnapshot().pricing).not.toBeNull();

    markPageSignedOut();

    expect(customerCommerceStore.getSnapshot()).toMatchObject({
      availability: null,
      memberships: null,
      pricing: null,
      isConfigured: true,
      isLoading: false,
    });
  });
});
