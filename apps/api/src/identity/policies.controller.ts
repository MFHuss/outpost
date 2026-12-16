import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { acceptPoliciesSchema, type AcceptPoliciesInput } from '@outpost/validation';
import { CurrentUser } from '../auth/decorators.js';
import { LimitPerHour } from '../auth/throttle.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import type { User } from '../generated/prisma/client.js';
import { AcceptPoliciesDto, PoliciesOverviewDto } from './dto.js';
import { PoliciesService } from './policies.service.js';

/** Terms and privacy notice versions (ADR 0052). Both answer `current: []` until one is published. */
@ApiTags('me')
@ApiBearerAuth()
@Controller('v1/me/policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  @ApiOkResponse({ type: PoliciesOverviewDto })
  async get(@CurrentUser() user: User): Promise<PoliciesOverviewDto> {
    return toOverviewDto(await this.policies.overview(user.id));
  }

  @Post()
  @HttpCode(200)
  @LimitPerHour(20)
  @ApiOkResponse({ type: PoliciesOverviewDto })
  @ApiConflictResponse({ description: 'policy_changed: a version is not the current one.' })
  async accept(
    @CurrentUser() user: User,
    @Body(new ZodBody(acceptPoliciesSchema)) dto: AcceptPoliciesDto,
  ): Promise<PoliciesOverviewDto> {
    const body = dto as AcceptPoliciesInput;
    return toOverviewDto(await this.policies.accept(user.id, body.accept));
  }
}

function toOverviewDto(o: Awaited<ReturnType<PoliciesService['overview']>>): PoliciesOverviewDto {
  return {
    current: o.current,
    history: o.history.map((h) => ({ ...h, acceptedAt: h.acceptedAt.toISOString() })),
  };
}
