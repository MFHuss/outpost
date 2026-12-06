import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { ZodBody } from '../common/zod-body.pipe.js';
import type { User } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FIELD_CIPHER, type FieldCipher } from './field-cipher.js';

/** Bump when the consent sentence on screen 1.8 changes. */
export const SENSITIVE_POLICY_VERSION = '2026-09-30';

class PrivateInterestsDto {
  @ApiProperty({ type: [String], format: 'uuid' }) tagIds!: string[];
  @ApiProperty({ type: String, nullable: true, description: 'The consent in force, if any.' })
  consentedAt!: string | null;
}

class SetPrivateInterestsBody {
  @ApiProperty({ type: [String], format: 'uuid' }) tagIds!: string[];
  @ApiProperty({ enum: [true], description: 'The person ticked the consent sentence.' })
  consent!: true;
}

/**
 * Screens 1.8 and 9.2: culture, faith, identity and language interests chosen
 * privately (ADR 0008). Optional, consented, encrypted, every read audited,
 * hard-deleted on removal or when consent is withdrawn. Used only to shape the
 * person's own Explore; never shown to anyone else.
 */
@Injectable()
export class SensitiveInterestsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(FIELD_CIPHER) private readonly cipher: FieldCipher,
  ) {}

  private context(userId: string) {
    return { userId, purpose: 'sensitive_interests' };
  }

  private async activeConsent(userId: string) {
    return this.prisma.consent.findFirst({
      where: { userId, purpose: 'sensitive_interests', withdrawnAt: null },
      orderBy: { grantedAt: 'desc' },
    });
  }

  /** Decrypts and audit-logs the read with its purpose. */
  async read(
    userId: string,
    actorId: string,
    purpose: 'self_view' | 'explore_ranking',
  ): Promise<string[]> {
    const rows = await this.prisma.userSensitiveInterest.findMany({ where: { userId } });
    if (!rows.length) return [];
    const ids = await Promise.all(
      rows.map((r) => this.cipher.decrypt(r.tagCiphertext, this.context(userId))),
    );
    await this.prisma.auditLogEntry.create({
      data: {
        actorId,
        action: 'sensitive_interests.read',
        subjectType: 'user',
        subjectId: userId,
        metadata: { purpose, count: ids.length },
      },
    });
    return ids;
  }

  async get(user: User): Promise<PrivateInterestsDto> {
    const consent = await this.activeConsent(user.id);
    return {
      tagIds: consent ? await this.read(user.id, user.id, 'self_view') : [],
      consentedAt: consent?.grantedAt.toISOString() ?? null,
    };
  }

  async set(user: User, tagIds: string[]): Promise<PrivateInterestsDto> {
    const unique = [...new Set(tagIds)];
    const tags = await this.prisma.tag.findMany({
      where: { id: { in: unique }, status: 'active' },
    });
    if (tags.length !== unique.length || tags.some((t) => !t.isSensitive)) {
      throw new BadRequestException({ code: 'not_a_private_interest' });
    }
    const ciphertexts = await Promise.all(
      unique.map((id) => this.cipher.encrypt(id, this.context(user.id))),
    );
    await this.prisma.$transaction(async (tx) => {
      let consent = await tx.consent.findFirst({
        where: { userId: user.id, purpose: 'sensitive_interests', withdrawnAt: null },
      });
      if (!consent || consent.policyVersion !== SENSITIVE_POLICY_VERSION) {
        if (consent)
          await tx.consent.update({ where: { id: consent.id }, data: { withdrawnAt: new Date() } });
        consent = await tx.consent.create({
          data: {
            userId: user.id,
            purpose: 'sensitive_interests',
            policyVersion: SENSITIVE_POLICY_VERSION,
          },
        });
      }
      await tx.userSensitiveInterest.deleteMany({ where: { userId: user.id } });
      await tx.userSensitiveInterest.createMany({
        data: ciphertexts.map((tagCiphertext) => ({
          userId: user.id,
          tagCiphertext,
          consentId: consent.id,
        })),
      });
    });
    return this.get(user);
  }

  /** Withdrawing consent hard-deletes everything (ADR 0008). */
  async withdraw(user: User): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.userSensitiveInterest.deleteMany({ where: { userId: user.id } }),
      this.prisma.consent.updateMany({
        where: { userId: user.id, purpose: 'sensitive_interests', withdrawnAt: null },
        data: { withdrawnAt: new Date() },
      }),
    ]);
  }
}

@ApiTags('me')
@ApiBearerAuth()
@Controller('v1/me/private-interests')
export class SensitiveInterestsController {
  constructor(private readonly interests: SensitiveInterestsService) {}

  @Get()
  @ApiOkResponse({ type: PrivateInterestsDto })
  get(@CurrentUser() user: User): Promise<PrivateInterestsDto> {
    return this.interests.get(user);
  }

  @Put()
  @ApiOkResponse({ type: PrivateInterestsDto })
  set(
    @CurrentUser() user: User,
    @Body(
      new ZodBody(
        z.object({
          tagIds: z.array(z.uuid()).max(20),
          consent: z.literal(true, 'errors.consent.required'),
        }),
      ),
    )
    body: SetPrivateInterestsBody,
  ): Promise<PrivateInterestsDto> {
    return this.interests.set(user, body.tagIds);
  }

  @Delete()
  @HttpCode(204)
  async withdraw(@CurrentUser() user: User): Promise<void> {
    await this.interests.withdraw(user);
  }
}
