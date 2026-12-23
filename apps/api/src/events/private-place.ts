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
 * Deletes the private place of one event, or of every event someone hosts. The one
 * way to do it (ADR 0023), because the arrival note can say as much as the address
 * (ADR 0062): each caller has to say what happens to it. `clear` it when the event
 * is off or the host is gone, venue or home alike. `keep` it only when something
 * else decides: an edit (arrivalNoteAfterEdit), or a removal, where an event's text
 * stays as evidence for staff (ADR 0056). Safe to call when there is no place.
 */
export async function purgePrivatePlaces(
  db: Db & Pick<PrismaService, 'event'>,
  where: { eventId: string } | { hostUserId: string },
  arrivalNote: 'clear' | 'keep',
): Promise<void> {
  const event = 'eventId' in where ? { id: where.eventId } : { hostUserId: where.hostUserId };
  await db.eventPrivatePlace.deleteMany({ where: { event } });
  if (arrivalNote === 'clear') {
    await db.event.updateMany({
      where: { ...event, arrivalNote: { not: null } },
      data: { arrivalNote: null },
    });
  }
}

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

  async address(eventId: string, db: Db = this.prisma): Promise<string | null> {
    const row = await db.eventPrivatePlace.findUnique({ where: { eventId } });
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
