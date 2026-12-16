import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
const del = vi.fn();
vi.mock('@/lib/api', () => ({
  serverApi: async () => ({ GET: get, POST: post, DELETE: del }),
  errorKey: () => 'errors.generic',
}));
vi.mock('@/lib/env', () => ({ env: () => ({ APP_URL: 'https://outpost.example' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

const { commitPaid, getCancelImpact, getCancelPreview, giveUpSpot } = await import('./pay-actions');

const ids = { eventId: 'e1', slug: 'pickup-soccer' };
const waitlistButton = { waitlist: true, amountCents: 1650 };
const payButton = { waitlist: false, amountCents: 1650 };

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  del.mockReset();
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

describe('giveUpSpot sends what the leave sheet showed (D001)', () => {
  const shown = { paidCents: 0, refundCents: 0, ifRefilledCents: 0 };

  it('puts all three figures on the leave, so the API checks them under the event lock', async () => {
    del.mockResolvedValue({ data: { status: 'cancelled' }, response: { status: 200 } });
    expect(await giveUpSpot(ids, shown)).toEqual({ done: true });
    expect(del.mock.calls[0]![1].params).toEqual({
      path: { id: 'e1' },
      query: { expectedPaidCents: 0, expectedRefundCents: 0, expectedIfRefilledCents: 0 },
    });
  });

  it('leaving the waitlist sends no figures', async () => {
    del.mockResolvedValue({ data: { status: 'cancelled' }, response: { status: 200 } });
    await giveUpSpot(ids);
    expect(del.mock.calls[0]![1].params.query).toBeUndefined();
  });

  it('returns what leaving does now when the API refuses with leave_changed', async () => {
    const now = {
      paidCents: 1650,
      refundCents: 0,
      ifRefilledCents: 1500,
      waitsForRefill: true,
      waitEndsAt: '2026-12-17T02:00:00.000Z',
    };
    del.mockResolvedValue({ error: { code: 'leave_changed', ...now }, response: { status: 409 } });
    expect(await giveUpSpot(ids, shown)).toEqual({
      leaveChanged: { code: 'leave_changed', ...now },
    });
  });

  it('treats any other refusal as an error', async () => {
    del.mockResolvedValue({ error: { code: 'payment_in_progress' }, response: { status: 409 } });
    expect(await giveUpSpot(ids, shown)).toEqual({ error: 'errors.generic' });
  });
});

describe('getCancelImpact (D010: read when the host opens the cancel sheet)', () => {
  it('returns the refunds the API computes now, or an error key', async () => {
    const impact = { refunded: 2, refundCents: 3300, released: 0 };
    get.mockResolvedValueOnce({ data: impact });
    expect(await getCancelImpact('e1')).toEqual({ impact });
    expect(get.mock.calls[0]![0]).toBe('/v1/events/{id}/payment/cancel-impact');
    get.mockResolvedValueOnce({ data: undefined, error: {} });
    expect(await getCancelImpact('e1')).toEqual({ error: 'errors.generic' });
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
