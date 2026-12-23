import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  NotFoundException,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, Public } from '../auth/decorators.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import { ENV, type Env } from '../config/env.js';
import { PAYMENT_STATES, PaymentActionDto, ParticipationResultDto } from '../events/dto.js';
import type { User } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CardsService, type CardView } from './cards.js';
import { PaidCommit } from './commit.js';
import { isOver, PaymentEngine } from './engine.js';
import { HOLD_OUTCOMES, holdOutcome, type HoldOutcome } from './hold-outcome.js';
import { PaidEvents } from './paid-events.js';
import { Refunds } from './refunds.js';
import { FakePaymentProvider } from './provider/fake.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from './provider/types.js';

class PaymentsConfigDto {
  @ApiProperty({ description: 'False when payments are off (no provider configured).' })
  enabled!: boolean;
  @ApiProperty({ enum: ['stripe', 'fake', 'none'] }) provider!: 'stripe' | 'fake' | 'none';
  @ApiProperty({ description: "Outpost's fee, in basis points, added to the host's price." })
  serviceFeeBps!: number;
  @ApiProperty() currency!: string;
}

class SetupIntentDto {
  @ApiProperty() setupIntentId!: string;
  @ApiProperty({ description: 'For Stripe.js (confirmCardSetup) in the browser.' })
  clientSecret!: string;
  @ApiProperty({ enum: ['stripe', 'fake'] }) provider!: 'stripe' | 'fake';
}

class CardDto implements CardView {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'visa' }) brand!: string;
  @ApiProperty({ example: '4242' }) last4!: string;
  @ApiProperty() expMonth!: number;
  @ApiProperty() expYear!: number;
  @ApiProperty() isDefault!: boolean;
}

class CancelPreviewDto {
  @ApiProperty({ description: 'What was charged (0 before go/no-go).' }) paidCents!: number;
  @ApiProperty({ description: 'Given back by the refund policy.' }) refundCents!: number;
  @ApiProperty({ description: 'Given back instead if the spot is refilled from the waitlist.' })
  ifRefilledCents!: number;
  @ApiProperty() waitsForRefill!: boolean;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  waitEndsAt!: Date | null;
  @ApiProperty({
    description:
      'A payment of this person, any attempt, is being checked again (pay_place_recheck): the sheet says we are still checking instead of "nothing is charged". Leaving is still allowed; what the check finds is cancelled or refunded in full. Not compared when leaving.',
  })
  paymentChecking!: boolean;
}

class CancelImpactDto {
  @ApiProperty({ description: 'People charged who would get everything back.' }) refunded!: number;
  @ApiProperty() refundCents!: number;
  @ApiProperty({ description: 'People with a hold or a commitment, released at no charge.' })
  released!: number;
}

class MyPaymentDto {
  @ApiProperty({ enum: ['going', 'waitlisted', 'cancelled', 'none'] })
  status!: 'going' | 'waitlisted' | 'cancelled' | 'none';
  @ApiPropertyOptional({ enum: PAYMENT_STATES, nullable: true, type: String })
  paymentState!: (typeof PAYMENT_STATES)[number] | null;
  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description:
      'The frozen price of the spot: all in, or the host price alone on a rejoin that carries an earlier fee.',
  })
  amountCents!: number | null;
  @ApiProperty({
    description:
      'What joining charges: the all-in price, or the host price alone while a service fee this person paid earlier for this event is kept (payments.md).',
  })
  joinPriceCents!: number;
  @ApiPropertyOptional({ nullable: true, type: String, format: 'uuid' })
  paymentMethodId!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, format: 'date-time' })
  holdFixBy!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: String, format: 'date-time' })
  offerExpiresAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) waitlistPosition!: number | null;
  @ApiProperty({ description: 'Charged and not refunded.' }) chargedCents!: number;
  @ApiProperty() refundedCents!: number;
  @ApiProperty({ description: 'Refunds sent or waiting for a refill.' })
  refundPendingCents!: number;
  @ApiProperty({
    description:
      'A payment was given up on with no record at the provider and is being checked again (pay_place_recheck), or a hold with no answer is still being placed again (pay_hold_retry): say nothing about money yet.',
  })
  paymentChecking!: boolean;
  @ApiProperty({
    enum: HOLD_OUTCOMES,
    description:
      'What the newest payment came to, to say what happened once paymentState is `released`: `placed` (there was a hold on the card), `declined` (the card or the bank check failed, and certainly nothing was held or charged), `open` (no answer yet), `none` (no payment, one that ended before it was held, or one that may have been held: say only that nothing was charged).',
  })
  holdOutcome!: HoldOutcome;
  @ApiPropertyOptional({ type: PaymentActionDto, description: '3-D Secure still to finish.' })
  action?: PaymentActionDto;
}

class ConfirmSetupBody {
  @ApiProperty() setupIntentId!: string;
}

class FixCardBody {
  @ApiProperty({ format: 'uuid' }) paymentMethodId!: string;
}

class FakeConfirmBody {
  @ApiProperty() setupIntentId!: string;
  @ApiPropertyOptional({
    enum: ['visa', 'declined', 'insufficient_funds', 'authentication_required'],
  })
  card?: 'visa' | 'declined' | 'insufficient_funds' | 'authentication_required';
}

const confirmSchema = z.object({ setupIntentId: z.string().min(3).max(255) });
const fixSchema = z.object({ paymentMethodId: z.uuid() });
const fakeConfirmSchema = z.object({
  setupIntentId: z.string().min(3).max(255),
  card: z
    .enum(['visa', 'declined', 'insufficient_funds', 'authentication_required'])
    .default('visa'),
});

/** Saved cards (9.4), fixing a failed hold (4.7) and 3-D Secure follow-up (4.2). */
@ApiTags('payments')
@ApiBearerAuth()
@Controller('v1')
export class PaymentsController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
    private readonly cards: CardsService,
    private readonly paid: PaidCommit,
    private readonly engine: PaymentEngine,
    private readonly prisma: PrismaService,
    private readonly refunds: Refunds,
    private readonly paidEvents: PaidEvents,
  ) {}

  @Public()
  @Get('payments/config')
  @ApiOkResponse({ type: PaymentsConfigDto })
  config(): PaymentsConfigDto {
    return {
      enabled: !!this.provider,
      provider: this.provider?.name ?? 'none',
      serviceFeeBps: this.env.PAYMENTS_SERVICE_FEE_BPS,
      currency: 'CAD',
    };
  }

  @Get('me/payment-methods')
  @ApiOkResponse({ type: [CardDto] })
  list(@CurrentUser() user: User) {
    return this.cards.list(user);
  }

  @Post('me/payment-methods/setup')
  @HttpCode(200)
  @ApiOkResponse({ type: SetupIntentDto })
  setup(@CurrentUser() user: User): Promise<SetupIntentDto> {
    return this.cards.startSetup(user) as Promise<SetupIntentDto>;
  }

  @Post('me/payment-methods')
  @HttpCode(200)
  @ApiOkResponse({ type: CardDto })
  confirm(@CurrentUser() user: User, @Body(new ZodBody(confirmSchema)) body: ConfirmSetupBody) {
    return this.cards.confirm(user, body.setupIntentId);
  }

  @Post('me/payment-methods/:id/default')
  @HttpCode(200)
  @ApiOkResponse({ type: [CardDto] })
  setDefault(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.setDefault(user, id);
  }

  @Delete('me/payment-methods/:id')
  @ApiOkResponse({ type: [CardDto] })
  remove(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.remove(user, id);
  }

  /** Screen 4.7: try a hold again with another (or the same, updated) card. */
  @Post('events/:id/payment/fix')
  @HttpCode(200)
  @ApiOkResponse({ type: ParticipationResultDto })
  fix(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) eventId: string,
    @Body(new ZodBody(fixSchema)) body: FixCardBody,
  ) {
    return this.paid.fixCard(user, eventId, body.paymentMethodId);
  }

  /** The event page's paid panel (4.2, 4.6 to 4.9): where my money and spot stand. */
  @Get('events/:id/payment/me')
  @ApiOkResponse({ type: MyPaymentDto })
  async mine(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) eventId: string,
  ): Promise<MyPaymentDto> {
    const part = await this.prisma.participation.findUnique({
      where: { eventId_userId: { eventId, userId: user.id } },
      include: {
        payments: { orderBy: { attempt: 'desc' }, include: { refunds: true } },
      },
    });
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { allInPriceCents: true, priceCents: true, status: true, confirmedAt: true },
    });
    // A spot still `going` once the event is over had no captured payment when
    // it ended (OQ-21). It is no longer a spot to show or act on, as `attended`
    // isn't: the panel reads it as over, never as "you're in".
    const over = !!event && isOver(event);
    const status =
      part &&
      ['going', 'waitlisted', 'cancelled'].includes(part.status) &&
      !(over && part.status === 'going')
        ? (part.status as 'going' | 'waitlisted' | 'cancelled')
        : 'none';
    const refunds = part?.payments.flatMap((p) => p.refunds) ?? [];
    const sum = (rs: typeof refunds) => rs.reduce((s, r) => s + r.amountCents, 0);
    const captured = part?.payments.filter((p) => p.status === 'captured') ?? [];
    const refundedCents = sum(refunds.filter((r) => r.status === 'succeeded'));
    const joinPriceCents = event
      ? await this.paid.joinPrice(
          this.prisma,
          { all_in_price_cents: event.allInPriceCents, price_cents: event.priceCents },
          part?.id,
        )
      : 0;
    let action: PaymentActionDto | undefined;
    if (status === 'going' && part?.payments[0]?.status === 'requires_action') {
      const outcome = await this.paid.outcome(part.id);
      if ('action' in outcome) action = outcome.action;
    }
    return {
      status,
      paymentState: part?.paymentState ?? null,
      amountCents: part?.amountCents ?? null,
      joinPriceCents,
      paymentMethodId: part?.paymentMethodId ?? null,
      holdFixBy: part?.holdFixBy ?? null,
      offerExpiresAt: part?.offerExpiresAt ?? null,
      waitlistPosition: part?.waitlistPosition ?? null,
      chargedCents: captured.reduce((s, p) => s + p.amountCents, 0) - refundedCents,
      refundedCents,
      refundPendingCents: sum(
        refunds.filter((r) => ['pending', 'awaiting_refill'].includes(r.status)),
      ),
      paymentChecking:
        !!part && (await this.engine.checkingPayments(this.prisma, [part.id])).has(part.id),
      holdOutcome: holdOutcome(part?.payments[0], event),
      action,
    };
  }

  /** Screen 4.9: what cancelling my spot now would give back. */
  @Get('events/:id/payment/cancel-preview')
  @ApiOkResponse({ type: CancelPreviewDto })
  async cancelPreview(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) eventId: string) {
    const part = await this.prisma.participation.findUnique({
      where: { eventId_userId: { eventId, userId: user.id } },
      include: { event: { select: { status: true } } },
    });
    // Over: nothing left to cancel (a spot still `going` then is settled after it).
    if (!part || part.status !== 'going' || !part.paymentState || isOver(part.event)) {
      throw new NotFoundException({ code: 'not_participating' });
    }
    const preview = await this.refunds.preview(part.id);
    const checking = await this.engine.checkingPayments(this.prisma, [part.id]);
    return { ...preview, paymentChecking: checking.has(part.id) };
  }

  /** Screen 5.11: what cancelling the event now would do to the people in it. */
  @Get('events/:id/payment/cancel-impact')
  @ApiOkResponse({ type: CancelImpactDto })
  async cancelImpact(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) eventId: string) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException({ code: 'event_not_found' });
    if (event.hostUserId !== user.id) throw new ForbiddenException({ code: 'not_event_host' });
    return this.prisma.$transaction((tx) => this.paidEvents.cancelImpact(tx, eventId));
  }

  /** After 3-D Secure in the browser: read the payment again rather than wait for the webhook. */
  @Post('payments/:id/refresh')
  @HttpCode(200)
  @ApiOkResponse({ type: ParticipationResultDto })
  async refresh(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: { participation: true },
    });
    if (!payment || payment.participation.userId !== user.id) {
      throw new ForbiddenException({ code: 'not_your_payment' });
    }
    await this.engine.refresh(id);
    return this.paid.outcome(payment.participationId);
  }

  // -------------------------------------------------------------------------
  // The fake provider's stand-in for Stripe.js. Only with PAYMENTS_PROVIDER=fake,
  // which env validation allows only when APP_ENV=local.
  // -------------------------------------------------------------------------

  private fake(): FakePaymentProvider {
    if (!(this.provider instanceof FakePaymentProvider)) {
      throw new ForbiddenException({ code: 'fake_provider_only' });
    }
    return this.provider;
  }

  @Post('payments/fake/confirm-setup')
  @HttpCode(200)
  @ApiOkResponse({ type: CardDto })
  async fakeConfirm(
    @CurrentUser() user: User,
    @Body(new ZodBody(fakeConfirmSchema)) body: FakeConfirmBody,
  ) {
    this.fake().confirmSetupIntent(body.setupIntentId, body.card ?? 'visa');
    return this.cards.confirm(user, body.setupIntentId);
  }

  @Post('payments/:id/fake/complete-action')
  @HttpCode(200)
  @ApiOkResponse({ type: ParticipationResultDto })
  async fakeCompleteAction(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: { participation: true },
    });
    if (!payment?.providerPaymentIntentId || payment.participation.userId !== user.id) {
      throw new ForbiddenException({ code: 'not_your_payment' });
    }
    this.fake().completeAction(payment.providerPaymentIntentId);
    await this.engine.refresh(id);
    return this.paid.outcome(payment.participationId);
  }
}
