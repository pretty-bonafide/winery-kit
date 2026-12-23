import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FIXTURE from './__fixtures__/event.json';
import { fetchTicketRead } from './live-event.js';

const config = { baseUrl: 'https://store.example/api/public/v1/', publishableKey: 'pk' };
const URL_READ = `https://store.example/api/public/v1/events/${FIXTURE.id}`;

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

const readWith = (fetcher: typeof fetch, timeoutMs?: number) =>
  fetchTicketRead(FIXTURE.id, { ...config, fetcher, timeoutMs });

it('reads by ID with the publishable key, past every cache, with no cookies', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(FIXTURE));
  const [{ position: _position, ...general }] = FIXTURE.ticketClasses;
  expect(await readWith(fetcher)).toEqual({
    kind: 'ready',
    startsAt: FIXTURE.startsAt,
    endsAt: null,
    timezone: 'America/Los_Angeles',
    location: { name: 'Estate House', address: '100 Vineyard Road, Paso Robles, CA 93446' },
    membersOnly: false,
    salesWindow: FIXTURE.salesWindow,
    seatAvailability: { kind: 'available' },
    ticketClasses: [general],
  });
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe(URL_READ);
  expect(init).toMatchObject({ cache: 'no-store', credentials: 'omit', redirect: 'error' });
  expect(new Headers(init?.headers).get('x-publishable-key')).toBe('pk');
});

it('asks the store again on every view', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(FIXTURE));
  await readWith(fetcher);
  await readWith(fetcher);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('answers a 404 as not found', async () => {
  expect(await readWith(async () => new Response(null, { status: 404 }))).toEqual({
    kind: 'not-found',
  });
  expect(log).toHaveBeenCalledWith(expect.stringContaining(URL_READ));
});

it.each<[string, typeof fetch]>([
  ['a network failure', () => Promise.reject(new TypeError('offline'))],
  ['a 403', async () => new Response(null, { status: 403 })],
  ['a 500', async () => new Response(null, { status: 500 })],
  ['a body that is not JSON', async () => new Response('<html>')],
  ['a body of another shape', async () => Response.json({ ...FIXTURE, salesWindow: null })],
  [
    'a seat count above ten',
    async () => Response.json({ ...FIXTURE, seatAvailability: { kind: 'low', remaining: 30 } }),
  ],
])('fails, and says so in the console, on %s', async (_, fetcher) => {
  expect(await readWith(fetcher)).toEqual({ kind: 'failed' });
  expect(log).toHaveBeenCalledWith(expect.stringContaining(URL_READ), expect.anything());
});

it('shows the tickets though a field it does not use is wrong', async () => {
  const fields = { name: ' ', slug: '', productId: '', localDate: 'May', localTime: '99:99' };
  const fetcher = async () => Response.json({ ...FIXTURE, ...fields, description: undefined });
  expect((await readWith(fetcher)).kind).toBe('ready');
});

it('reads in a browser without AbortSignal.timeout (Safari 15)', async () => {
  vi.stubGlobal('AbortSignal', class {});
  const read = await readWith(async () => Response.json(FIXTURE));
  vi.unstubAllGlobals();
  expect(read.kind).toBe('ready');
});

it('fails a read whose body never ends', async () => {
  const stalls = async () => new Response(new ReadableStream());
  expect(await readWith(stalls, 5)).toEqual({ kind: 'failed' });
});

it.each([
  [404, 'not-found'],
  [500, 'failed'],
])('lets go of a %i whose body never ends', async (status, kind) => {
  const cancel = vi.fn();
  // As the browser does: aborting the request cancels a body still arriving.
  const stalls: typeof fetch = async (_, init) => {
    init?.signal?.addEventListener('abort', cancel);
    return new Response(new ReadableStream(), { status });
  };
  expect(await readWith(stalls)).toEqual({ kind });
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([200, 404, 500])('leaves no timer behind after a %i', async (status) => {
  vi.useFakeTimers();
  await readWith(async () => Response.json(FIXTURE, { status }));
  const timers = vi.getTimerCount();
  vi.useRealTimers();
  expect(timers).toBe(0);
});

it('fails a read that never answers', async () => {
  const hangs: typeof fetch = (_, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    });
  expect(await readWith(hangs, 5)).toEqual({ kind: 'failed' });
});
