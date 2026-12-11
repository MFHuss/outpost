import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from '../config/env.js';
import type { Event, RefundPolicy } from '../generated/prisma/client.js';
import type { Tx } from '../prisma/prisma.service.js';
import { OPEN_PAYMENT, PaymentEngine } from './engine.js';
import { PaymentJobs } from './payment-jobs.js';
import { allInPriceCents } from './pricing.js';
import { GO_NO_GO_DEFAULT_HOURS, goNoGoAt, HOUR_MS } from './timeline.js';

export interface PaidInput {
  priceCents?: number;
  refundPolicy?: RefundPolicy;
  goNoGoHoursBefore?: number;
  repeat?: string;
  visibility?: string;
}

/**
 * The paid-event rules the events module calls at create, edit, publish and
 * cancel (ADR 0030). Kept here so EventsService only gains a line at each step.
 */
@Injectable()
export class PaidEvents {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly engine: PaymentEngine,
    private readonly jobs: PaymentJobs,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(PaidEvents.name);
  }

  /** Columns for a new event (or a draft being edited). Free events get zeros. */
  fields(input: PaidInput, startsAt: Date, current?: Event) {
    const price = input.priceCents ?? current?.priceCents ?? 0;
    if (price <= 0) {
      return {
        priceCents: 0,
        feeBps: 0,
        allInPriceCents: 0,
        refundPolicy: 'none' as const,
        goNoGoAt: null,
      };
    }
    if (!this.engine.enabled) throw new ServiceUnavailableException({ code: 'payments_off' });
    if (input.repeat && input.repeat !== 'none')
      throw new BadRequestException({ code: 'paid_no_repeat' });
    if ((input.visibility ?? current?.visibility) === 'approval') {
      throw new BadRequestException({ code: 'paid_no_approval' });
    }
    const feeBps = current?.feeBps || this.env.PAYMENTS_SERVICE_FEE_BPS;
    const hours =
      input.goNoGoHoursBefore ??
      (current?.goNoGoAt
        ? Math.round((current.startsAt.getTime() - current.goNoGoAt.getTime()) / HOUR_MS)
        : GO_NO_GO_DEFAULT_HOURS);
    return {
      priceCents: price,
      feeBps,
      allInPriceCents: allInPriceCents(price, feeBps),
      refundPolicy: input.refundPolicy ?? current?.refundPolicy ?? 'none',
      goNoGoAt: goNoGoAt(startsAt, hours),
    };
  }

  /** Price, refund policy and timing are fixed once a paid event is published (ADR 0030). */
  assertEditable(event: Event, input: PaidInput & { startsAt?: string; durationMinutes?: number }) {
    if (event.status === 'draft') return;
    const paid = event.allInPriceCents > 0;
    const touchesTerms =
      input.priceCents !== undefined ||
      input.refundPolicy !== undefined ||
      input.goNoGoHoursBefore !== undefined;
    if (touchesTerms && (paid || (input.priceCents ?? 0) > 0)) {
      throw new ConflictException({ code: 'paid_terms_locked' });
    }
    if (paid && input.startsAt) throw new ConflictException({ code: 'paid_terms_locked' });
    if (paid && input.visibility === 'approval') {
      throw new BadRequestException({ code: 'paid_no_approval' });
    }
  }

  /** Publishing a paid event needs payments on and a host who can be paid (screen 5.4 links to 9.6). */
  async assertPublishable(tx: Tx, event: Event) {
    if (event.allInPriceCents <= 0) return;
    if (!this.engine.enabled) throw new ServiceUnavailableException({ code: 'payments_off' });
    const account = await tx.paymentAccount.findUnique({ where: { userId: event.hostUserId } });
    if (!account?.payoutsEnabled) throw new ConflictException({ code: 'payout_account_required' });
    if (!event.goNoGoAt || event.goNoGoAt.getTime() <= Date.now() + 60_000) {
      throw new BadRequestException({ code: 'go_no_go_passed' });
    }
  }

  async onPublished(tx: Tx, event: Event) {
    if (event.allInPriceCents <= 0 || !event.goNoGoAt) return;
    await this.jobs.scheduleEvent(tx, { id: event.id, goNoGoAt: event.goNoGoAt });
  }

  /**
   * The host cancels (screen 5.11), called with the event row locked. Before
   * go/no-go nobody has been charged and every hold is released. Once the event
   * is confirmed, captures and late joiners' charges are on their way to the
   * provider, and one that lands after the cancel would charge someone for a
   * cancelled event. So the host is refused while any payment is captured or
   * still open on a confirmed event. Cancelling with refunds arrives with the
   * refunds part of M3.
   */
  async assertHostCanCancel(tx: Tx, event: Event) {
    if (event.allInPriceCents <= 0) return;
    const charged = await tx.payment.count({
      where: {
        eventId: event.id,
        status: { in: event.status === 'open' ? ['captured'] : ['captured', ...OPEN_PAYMENT] },
      },
    });
    if (charged > 0) throw new ConflictException({ code: 'cancel_after_charge_unavailable' });
  }

  /**
   * Every way a paid event ends early goes through here, in the transaction
   * that sets it to `cancelled_by_host`: the host cancels (after
   * `assertHostCanCancel`), a moderator removes the event, the host is
   * suspended, or the host deletes their account. Those last three cannot be
   * refused, so this never throws for payments.
   *
   * It takes the event's row lock itself (the lock every payment result is
   * recorded under), then stops the payment jobs and releases every hold and
   * open charge. A capture queued after go/no-go then finds the event cancelled
   * and charges nobody (`PaymentEngine.capture`); one already at the provider
   * is recorded when it lands, as a capture with no spot behind it.
   *
   * Payments already captured cannot be refunded until refunds exist (the next
   * part of M3). They stay `captured` and are logged as an error for a person
   * to refund by hand; this only happens through moderation or account
   * deletion, since the host's own cancel is refused.
   */
  async onCancelled(tx: Tx, event: Pick<Event, 'id' | 'allInPriceCents'>) {
    if (event.allInPriceCents <= 0) return;
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${event.id}::uuid FOR UPDATE`;
    await this.jobs.cancelEvent(tx, event.id);
    const people = await tx.participation.findMany({
      where: {
        eventId: event.id,
        status: 'going',
        paymentState: { in: ['committed', 'hold_pending', 'held', 'hold_failed'] },
      },
    });
    for (const p of people) await this.engine.release(tx, p.id, { freeSpot: false });
    const captured = await tx.participation.count({
      where: { eventId: event.id, status: 'going', paymentState: 'captured' },
    });
    if (captured > 0) {
      this.logger.error({ eventId: event.id, captured }, 'paid_event_cancelled_with_captures');
    }
  }
}
