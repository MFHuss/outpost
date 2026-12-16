import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/lib/api', () => ({ serverApi: async () => ({ GET: get }) }));
const provider = vi.hoisted(() => ({ value: { kind: 'stripe' } as unknown }));
vi.mock('@/lib/payments', () => ({ cardProvider: async () => provider.value }));

const { getPaidState } = await import('./data');

const mine = { status: 'held' };
const answer = (me: unknown) =>
  get.mockImplementation(async (path: string) =>
    path === '/v1/me/payment-methods' ? { data: [] } : me,
  );

beforeEach(() => {
  get.mockReset();
  provider.value = { kind: 'stripe' };
});

describe('getPaidState', () => {
  it('returns the paid state when the API answers', async () => {
    answer({ data: mine });
    expect(await getPaidState('e1')).toMatchObject({ mine, cards: [] });
  });

  it('is null when payments are off, whatever else failed', async () => {
    provider.value = null;
    answer({ error: { code: 'internal' }, response: { status: 500 } });
    expect(await getPaidState('e1')).toBeNull();
  });

  it('is unavailable when the payment state could not be read', async () => {
    answer({ error: { code: 'internal' }, response: { status: 500 } });
    expect(await getPaidState('e1')).toBe('unavailable');
  });

  it('tells a suspended account apart from a failure', async () => {
    answer({ error: { code: 'account_suspended' }, response: { status: 403 } });
    expect(await getPaidState('e1')).toBe('suspended');
  });
});
