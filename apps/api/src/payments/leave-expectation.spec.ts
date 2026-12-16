import { BadRequestException, ConflictException } from '@nestjs/common';
import { leaveEventSchema } from '@outpost/validation';
import {
  assertCancelExpected,
  assertLeaveExpected,
  cancelExpectationSent,
  FREE_LEAVE,
  leaveExpectationSent,
  noteWithoutFigures,
} from './leave-expectation.js';
import { attendeeRefund } from './refund-policy.js';

function refusal(fn: () => void) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ConflictException);
    return (e as ConflictException).getResponse();
  }
  return null;
}

const H = 3600_000;
const startsAt = new Date('2026-12-19T02:00:00Z');
/** $15 for the host plus a $1.50 fee, on a policy that gives everything back until 48 hours before. */
const charged = (now: Date) => ({
  paidCents: 1650,
  ...attendeeRefund({
    policy: 'full_until_48h',
    paidCents: 1650,
    serviceFeeCents: 150,
    startsAt,
    now,
  }),
});
const sheet = (o: { paidCents: number; refundCents: number; ifRefilledCents: number }) => ({
  expectedPaidCents: o.paidCents,
  expectedRefundCents: o.refundCents,
  expectedIfRefilledCents: o.ifRefilledCents,
});

describe('assertLeaveExpected (giving up a paid spot checks what the sheet showed)', () => {
  it('checks nothing for older clients that send no figures', () => {
    expect(refusal(() => assertLeaveExpected({}, charged(startsAt)))).toBeNull();
    expect(refusal(() => assertLeaveExpected(undefined, FREE_LEAVE))).toBeNull();
  });

  it('refuses some figures without the others, before anything is compared', () => {
    for (const part of [
      { expectedPaidCents: 0 },
      { expectedPaidCents: 0, expectedRefundCents: 0 },
      { expectedIfRefilledCents: 0 },
    ]) {
      expect(() => leaveExpectationSent(part)).toThrow(BadRequestException);
      expect(() => assertLeaveExpected(part, FREE_LEAVE)).toThrow(BadRequestException);
    }
  });

  it('lets the leave through when the sheet showed what leaving does now', () => {
    expect(refusal(() => assertLeaveExpected(sheet(FREE_LEAVE), FREE_LEAVE))).toBeNull();
    const early = charged(new Date(startsAt.getTime() - 72 * H));
    expect(refusal(() => assertLeaveExpected(sheet(early), early))).toBeNull();
  });

  // D001: the sheet opened before go/no-go said "Nothing is charged"; go/no-go has since
  // captured the card, 47 hours before the start, so leaving now gives nothing back.
  it('refuses "Nothing is charged" once the card was charged, with what is true now', () => {
    const late = charged(new Date(startsAt.getTime() - 47 * H));
    expect(late.refundCents).toBe(0);
    expect(refusal(() => assertLeaveExpected(sheet(FREE_LEAVE), late))).toEqual({
      code: 'leave_changed',
      ...late,
    });
  });

  it('refuses "You get $15 back" once the 48-hour line has passed', () => {
    const early = charged(new Date(startsAt.getTime() - 48 * H - 60_000));
    const late = charged(new Date(startsAt.getTime() - 48 * H + 60_000));
    expect(early.refundCents).toBe(1500);
    expect(refusal(() => assertLeaveExpected(sheet(early), late))).toMatchObject({
      code: 'leave_changed',
      paidCents: 1650,
      refundCents: 0,
    });
  });

  it('reads the figures from the query string', () => {
    expect(
      leaveEventSchema.parse({
        expectedPaidCents: '1650',
        expectedRefundCents: '0',
        expectedIfRefilledCents: '1500',
      }),
    ).toEqual({ expectedPaidCents: 1650, expectedRefundCents: 0, expectedIfRefilledCents: 1500 });
    expect(leaveEventSchema.parse({})).toEqual({});
    expect(leaveEventSchema.safeParse({ expectedPaidCents: '-1' }).success).toBe(false);
    expect(leaveEventSchema.safeParse({ expectedPaidCents: 'abc' }).success).toBe(false);
  });

  it('refuses an empty or blank figure instead of reading it as 0', () => {
    for (const blank of ['', ' ', '1.5', '1e3']) {
      expect(leaveEventSchema.safeParse({ expectedPaidCents: blank }).success).toBe(false);
    }
  });
});

describe('noteWithoutFigures (an older client, so it shows when none are left)', () => {
  it('logs one line with no ids when the figures are missing, and nothing when sent', () => {
    const info = vi.fn();
    noteWithoutFigures({ info }, 'leave', 'confirmed', false);
    expect(info).toHaveBeenCalledWith(
      { request: 'leave', eventStatus: 'confirmed' },
      'paid_request_without_figures',
    );
    noteWithoutFigures({ info }, 'cancel', 'open', true);
    expect(info).toHaveBeenCalledTimes(1);
  });
});

describe('assertCancelExpected (the host cancel checks the refunds the sheet showed)', () => {
  const now = { refunded: 12, refundCents: 19_800, released: 3 };

  it('checks nothing without figures, and refuses one alone', () => {
    expect(refusal(() => assertCancelExpected({}, now))).toBeNull();
    expect(cancelExpectationSent({})).toBe(false);
    expect(() => cancelExpectationSent({ expectedRefunded: 12 })).toThrow(BadRequestException);
    expect(() => cancelExpectationSent({ expectedRefundCents: 0 })).toThrow(BadRequestException);
  });

  it('lets the cancel through on the same refunds, whatever happened to the holds', () => {
    const shown = { expectedRefunded: 12, expectedRefundCents: 19_800 };
    expect(refusal(() => assertCancelExpected(shown, { ...now, released: 9 }))).toBeNull();
  });

  it('refuses other refunds, with the impact now', () => {
    const shown = { expectedRefunded: 12, expectedRefundCents: 19_800 };
    const more = { refunded: 20, refundCents: 33_000, released: 0 };
    expect(refusal(() => assertCancelExpected(shown, more))).toEqual({
      code: 'cancel_changed',
      ...more,
    });
  });
});
