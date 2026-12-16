import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators.js';
import type { User } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Payouts, type PayoutAccountView } from './payouts.js';
import { FakePaymentProvider } from './provider/fake.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from './provider/types.js';

class EarlyPayoutTermsDto {
  @ApiProperty({ description: 'Share of the host amount paid early, in basis points.' })
  shareBps!: number;
  @ApiProperty() capCents!: number;
  @ApiProperty({ description: 'Completed paid events needed to qualify.' }) minEvents!: number;
}

class PayoutAccountDto implements PayoutAccountView {
  @ApiProperty({ enum: ['none', 'onboarding', 'restricted', 'active'] })
  status!: PayoutAccountView['status'];
  @ApiProperty() detailsSubmitted!: boolean;
  @ApiProperty() payoutsEnabled!: boolean;
  @ApiProperty({ type: [String] }) requirementsDue!: string[];
  @ApiProperty({ description: 'Gets an early payout when an event confirms (ADR 0014).' })
  trusted!: boolean;
  @ApiProperty() completedPaidEvents!: number;
  @ApiProperty({ type: EarlyPayoutTermsDto }) early!: EarlyPayoutTermsDto;
}

class OnboardingLinkDto {
  @ApiProperty({ description: "One-time link to the provider's hosted onboarding." }) url!: string;
}

class PayoutEventDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: Date;
}

class PayoutDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: PayoutEventDto }) event!: PayoutEventDto;
  @ApiProperty({ enum: ['early', 'final'] }) part!: 'early' | 'final';
  @ApiProperty() amountCents!: number;
  @ApiProperty() reversedCents!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: ['pending', 'paid', 'failed', 'reversed'] })
  status!: 'pending' | 'paid' | 'failed' | 'reversed';
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
}

/** Screen 9.6: the host's payout account (Stripe Connect) and payout history. */
@ApiTags('payments')
@ApiBearerAuth()
@Controller('v1')
export class PayoutsController {
  constructor(
    private readonly payouts: Payouts,
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
  ) {}

  @Get('me/payout-account')
  @ApiOkResponse({ type: PayoutAccountDto })
  account(@CurrentUser() user: User) {
    return this.payouts.view(user);
  }

  @Post('me/payout-account/onboarding')
  @HttpCode(200)
  @ApiOkResponse({ type: OnboardingLinkDto })
  onboarding(@CurrentUser() user: User) {
    return this.payouts.onboarding(user);
  }

  /** Back from onboarding: read the account again rather than wait for the webhook. */
  @Post('me/payout-account/refresh')
  @HttpCode(200)
  @ApiOkResponse({ type: PayoutAccountDto })
  refresh(@CurrentUser() user: User) {
    return this.payouts.refresh(user);
  }

  @Get('me/payouts')
  @ApiOkResponse({ type: [PayoutDto] })
  @ApiQuery({
    name: 'eventId',
    required: false,
    type: String,
    format: 'uuid',
    description:
      "One event's payouts only (the manage screen). Still the viewer's own payouts: empty for a co-host.",
  })
  history(
    @CurrentUser() user: User,
    @Query('eventId', new ParseUUIDPipe({ optional: true })) eventId?: string,
  ) {
    return this.payouts.history(user, eventId);
  }

  /** The fake provider's stand-in for finishing Stripe's hosted onboarding (local only). */
  @Post('payments/fake/complete-onboarding')
  @HttpCode(200)
  @ApiOkResponse({ type: PayoutAccountDto })
  async fakeCompleteOnboarding(@CurrentUser() user: User) {
    if (!(this.provider instanceof FakePaymentProvider)) {
      throw new ForbiddenException({ code: 'fake_provider_only' });
    }
    const account = await this.prisma.paymentAccount.findUnique({ where: { userId: user.id } });
    if (!account) throw new ForbiddenException({ code: 'no_payout_account' });
    this.provider.completeOnboarding(account.providerAccountId);
    return this.payouts.refresh(user);
  }
}
