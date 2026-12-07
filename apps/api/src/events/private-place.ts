import { BadRequestException, Inject, Injectable, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { createFieldCipher, FIELD_CIPHER, type FieldCipher } from '../privacy/field-cipher.js';

/** Calgary is roughly 51 N: two decimals is about 1.1 km north-south and 0.7 km east-west. */
export function roundArea(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface PrivatePlaceInput {
  address: string;
  areaName: string;
  lat: number;
  lng: number;
}

type Db = Pick<PrismaService, 'eventPrivatePlace'>;

/**
 * Private places (ADR 0019). The street address only ever leaves this class
 * decrypted through `address()`, and callers must have checked the viewer first
 * (`canSeeLocation`). Nothing here logs the address.
 */
@Injectable()
export class PrivatePlaces {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(FIELD_CIPHER) private readonly cipher: FieldCipher,
  ) {}

  private context(eventId: string) {
    return { purpose: 'event_private_place', eventId };
  }

  /** Replaces the event's private place. Throws 503 `feature_unavailable` if encryption isn't set up. */
  async set(db: Db, eventId: string, input: PrivatePlaceInput): Promise<void> {
    const addressEnc = await this.cipher.encrypt(input.address, this.context(eventId));
    const data = {
      addressEnc,
      areaName: input.areaName,
      areaLat: roundArea(input.lat),
      areaLng: roundArea(input.lng),
    };
    await db.eventPrivatePlace.upsert({
      where: { eventId },
      create: { eventId, ...data },
      update: data,
    });
  }

  /** Cancellation and account deletion. Safe to call when there is none. */
  async purge(db: Db, where: { eventId?: string; hostUserId?: string }): Promise<void> {
    await db.eventPrivatePlace.deleteMany({
      where: {
        ...(where.eventId && { eventId: where.eventId }),
        ...(where.hostUserId && { event: { hostUserId: where.hostUserId } }),
      },
    });
  }

  async address(eventId: string): Promise<string | null> {
    const row = await this.prisma.eventPrivatePlace.findUnique({ where: { eventId } });
    if (!row) return null;
    return this.cipher.decrypt(row.addressEnc, this.context(eventId));
  }
}

export function requireOne(input: { venueId?: string; privatePlace?: unknown }) {
  if (input.venueId && input.privatePlace) {
    throw new BadRequestException({ code: 'place_ambiguous' });
  }
}

@Module({
  providers: [
    PrivatePlaces,
    { provide: FIELD_CIPHER, inject: [ENV], useFactory: (env: Env) => createFieldCipher(env) },
  ],
  exports: [PrivatePlaces],
})
export class PrivatePlacesModule {}
