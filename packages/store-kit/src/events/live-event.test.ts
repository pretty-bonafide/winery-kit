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
  expect(await readWith(fetcher)).toEqual({
    kind: 'ready',
    membersOnly: false,
    salesWindow: FIXTURE.salesWindow,
    seatAvailability: { kind: 'available' },
    ticketClasses: FIXTURE.ticketClasses,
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

it('fails a read that never answers', async () => {
  const hangs: typeof fetch = (_, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    });
  expect(await readWith(hangs, 5)).toEqual({ kind: 'failed' });
});
