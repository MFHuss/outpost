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
const waitlistButton = { waitlist: true, amountCents: 1650 };
const payButton = { waitlist: false, amountCents: 1650 };

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  post.mockResolvedValue({ data: { status: 'waitlisted' }, response: { status: 200 } });
});

describe('commitPaid sends what the button showed', () => {
  it('lets the API check the waitlist button and the amount, in one call', async () => {
    expect(await commitPaid(ids, 'card1', waitlistButton)).toMatchObject({ done: true });
    expect(get).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]![1].body).toMatchObject({
      paymentMethodId: 'card1',
      expectWaitlist: true,
      expectedAmountCents: 1650,
    });
    await commitPaid(ids, 'card1', payButton);
    expect(post.mock.calls[1]![1].body).toMatchObject({
      expectWaitlist: false,
      expectedAmountCents: 1650,
    });
  });

  it('returns what is true now when the API refuses with join_changed', async () => {
    post.mockResolvedValue({
      error: { code: 'join_changed', waitlist: false, amountCents: 1500 },
      response: { status: 409 },
    });
    expect(await commitPaid(ids, 'card1', waitlistButton)).toEqual({
      changed: { waitlist: false, amountCents: 1500 },
    });
  });

  it('treats any other refusal as an error', async () => {
    post.mockResolvedValue({ error: { code: 'event_full' }, response: { status: 409 } });
    expect(await commitPaid(ids, 'card1', payButton)).toEqual({ error: 'errors.generic' });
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
