import { attendeeRefund } from './refund-policy.js';

const startsAt = new Date('2027-03-20T18:00:00Z');
const at = (hoursBefore: number) => new Date(startsAt.getTime() - hoursBefore * 3600_000);
const base = { paidCents: 1650, serviceFeeCents: 150, startsAt };

describe('attendeeRefund', () => {
  it('never refunds the service fee', () => {
    const r = attendeeRefund({ ...base, policy: 'full_until_48h', now: at(72) });
    expect(r).toMatchObject({ refundCents: 1500, waitsForRefill: false, waitEndsAt: null });
  });

  it('waits for a refill when the policy gives less, 48 hours or more ahead', () => {
    const none = attendeeRefund({ ...base, policy: 'none', now: at(72) });
    expect(none).toMatchObject({ refundCents: 0, ifRefilledCents: 1500, waitsForRefill: true });
    expect(none.waitEndsAt).toEqual(at(48));
    const half = attendeeRefund({ ...base, policy: 'half', now: at(48) });
    expect(half).toMatchObject({ refundCents: 750, ifRefilledCents: 1500, waitsForRefill: true });
  });

  it("applies only the host's policy inside 48 hours", () => {
    expect(attendeeRefund({ ...base, policy: 'none', now: at(10) })).toMatchObject({
      refundCents: 0,
      ifRefilledCents: 0,
      waitsForRefill: false,
    });
    expect(attendeeRefund({ ...base, policy: 'half', now: at(10) }).refundCents).toBe(750);
    expect(attendeeRefund({ ...base, policy: 'full_until_48h', now: at(47) }).refundCents).toBe(0);
  });

  it('rounds half down to whole cents', () => {
    const r = attendeeRefund({
      paidCents: 1101,
      serviceFeeCents: 100,
      startsAt,
      policy: 'half',
      now: at(5),
    });
    expect(r.refundCents).toBe(500);
  });
});
