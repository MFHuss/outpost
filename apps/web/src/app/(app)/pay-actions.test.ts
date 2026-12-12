import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/lib/api', () => ({
  serverApi: async () => ({ GET: get, POST: post }),
  errorKey: () => 'errors.generic',
}));
vi.mock('@/lib/env', () => ({ env: () => ({ APP_URL: 'https://outpost.example' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

const { commitPaid, getCancelPreview } = await import('./pay-actions');

const ids = { eventId: 'e1', slug: 'pickup-soccer' };
const spots = (taken: number) => ({ taken, min: 4, max: 8 });

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  post.mockResolvedValue({ data: { status: 'waitlisted' }, response: { status: 200 } });
});

describe('commitPaid from the "Join the waitlist" button', () => {
  it('does not commit, and so does not charge, when a spot has opened', async () => {
    get.mockResolvedValue({ data: { spots: spots(7) } });
    expect(await commitPaid(ids, 'card1', true)).toEqual({ reopened: true });
    expect(post).not.toHaveBeenCalled();
  });

  it('commits when the event is still full', async () => {
    get.mockResolvedValue({ data: { spots: spots(8) } });
    expect(await commitPaid(ids, 'card1', true)).toMatchObject({ done: true });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('refuses to guess when the event cannot be read', async () => {
    get.mockResolvedValue({ data: undefined });
    expect(await commitPaid(ids, 'card1', true)).toEqual({ error: 'errors.generic' });
    expect(post).not.toHaveBeenCalled();
  });

  it('the ordinary commit button never reads the event first', async () => {
    await commitPaid(ids, 'card1');
    expect(get).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('getCancelPreview', () => {
  it('returns the refund the API computes now, or an error key', async () => {
    const preview = { paidCents: 1500, refundCents: 650 };
    get.mockResolvedValueOnce({ data: preview });
    expect(await getCancelPreview('e1')).toEqual({ preview });
    get.mockResolvedValueOnce({ data: undefined, error: {} });
    expect(await getCancelPreview('e1')).toEqual({ error: 'errors.generic' });
  });
});
