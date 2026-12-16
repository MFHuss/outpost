import { BadRequestException, ConflictException } from '@nestjs/common';
import type { AttendeeRefund } from './refund-policy.js';

/** What leaving does now: the cancel preview's shape (screen 4.9). */
export type LeaveOutcome = AttendeeRefund & { paidCents: number };

/** Leaving before go/no-go, or after a payment that took nothing: free. */
export const FREE_LEAVE: LeaveOutcome = {
  paidCents: 0,
  refundCents: 0,
  ifRefilledCents: 0,
  waitsForRefill: false,
  waitEndsAt: null,
};

/** What the leave sheet showed when the person pressed "Give up my spot" (LeaveEventInput). */
export interface LeaveExpectation {
  expectedPaidCents?: number;
  expectedRefundCents?: number;
  expectedIfRefilledCents?: number;
}

/**
 * The sheet's figures come together or not at all (older clients send none). Some without the
 * others would check only part of what the sheet said, so that is refused with 400
 * `leave_expectation_incomplete` before anything is read or written. Returns whether there is
 * an expectation to check.
 */
export function leaveExpectationSent(input: LeaveExpectation): input is Required<LeaveExpectation> {
  const sent = [
    input.expectedPaidCents,
    input.expectedRefundCents,
    input.expectedIfRefilledCents,
  ].filter((v) => v !== undefined).length;
  if (sent !== 0 && sent !== 3) {
    throw new BadRequestException({
      code: 'leave_expectation_incomplete',
      message:
        'Send expectedPaidCents, expectedRefundCents and expectedIfRefilledCents together, or none.',
    });
  }
  return sent === 3;
}

/**
 * Refuses giving up a paid spot when what it does now is not what the sheet showed: it said
 * "Nothing is charged" and go/no-go has since charged the card, or the refund the policy gives
 * has dropped since the 48-hour line passed. 409 `leave_changed` carries what leaving does now,
 * so the sheet can show it and ask again. Nothing is released, refunded or given up: the
 * caller's transaction rolls back. Without an expectation (older clients) nothing is checked,
 * as before.
 */
export function assertLeaveExpected(input: LeaveExpectation | undefined, now: LeaveOutcome) {
  if (!input || !leaveExpectationSent(input)) return;
  if (
    input.expectedPaidCents !== now.paidCents ||
    input.expectedRefundCents !== now.refundCents ||
    input.expectedIfRefilledCents !== now.ifRefilledCents
  ) {
    throw new ConflictException({ code: 'leave_changed', ...now });
  }
}

/**
 * A paid leave or cancel that came without the sheet's figures (an older app) is not checked.
 * One structured line each time, with no ids or personal data, so the logs show when no client
 * sends such requests any more and the check can be made compulsory.
 */
export function noteWithoutFigures(
  logger: { info(obj: object, msg: string): void },
  request: 'leave' | 'cancel',
  eventStatus: string,
  sent: boolean,
) {
  if (!sent) logger.info({ request, eventStatus }, 'paid_request_without_figures');
}

/** What the host's cancel sheet showed (screen 5.11): people refunded and the amount. */
export interface CancelExpectation {
  expectedRefunded?: number;
  expectedRefundCents?: number;
}

/** Both figures or neither: one alone is 400 `cancel_expectation_incomplete`. */
export function cancelExpectationSent(
  input: CancelExpectation,
): input is Required<CancelExpectation> {
  const refundedSent = input.expectedRefunded !== undefined;
  const centsSent = input.expectedRefundCents !== undefined;
  if (refundedSent !== centsSent) {
    throw new BadRequestException({
      code: 'cancel_expectation_incomplete',
      message: 'Send expectedRefunded and expectedRefundCents together, or neither.',
    });
  }
  return refundedSent;
}

/**
 * Refuses the host's cancel when it would now refund other people or another amount than the
 * sheet showed (people joined and were charged, or left, since it opened). 409 `cancel_changed`
 * carries the impact now. Released holds are not compared: they cost nobody anything, and
 * before go/no-go every join changes them. Without an expectation nothing is checked.
 */
export function assertCancelExpected(
  input: CancelExpectation,
  now: { refunded: number; refundCents: number; released: number },
) {
  if (!cancelExpectationSent(input)) return;
  if (input.expectedRefunded !== now.refunded || input.expectedRefundCents !== now.refundCents) {
    throw new ConflictException({ code: 'cancel_changed', ...now });
  }
}
