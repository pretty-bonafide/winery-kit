import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCheckout } from './rest-cart-client';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the REST adapter's checkout", () => {
  it("keeps the site route's body: the UTMs alone, or nothing", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ url: 'https://checkout' })));
    vi.stubGlobal('fetch', fetcher);
    const acquisition = { utm: { source: 'ig' }, referrerDomain: 'instagram.com' };

    await createCheckout({ utm: { source: 'ig' }, acquisition });
    await createCheckout({ acquisition: { utm: null, referrerDomain: null, landingPath: '/' } });

    const bodies = fetcher.mock.calls.map((call) =>
      JSON.parse((call as unknown as [string, RequestInit])[1].body as string),
    );
    expect(bodies).toEqual([{ utm: { source: 'ig' } }, {}]);
  });
});
