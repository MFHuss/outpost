import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { lockEvents } from '../events/event-locks.js';
import type { Prisma, User } from '../generated/prisma/client.js';
import { emailHash } from '../identity/email-hash.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import type { VendorCreate, VendorUpdate } from '@outpost/validation';
import { ACTIVE_STATUSES, activeAndUpcoming, answerBy, goNoGoFor } from './booking-rules.js';
import { VendorBookings } from './vendor-bookings.js';

const PAGE = 50;

/**
 * Staff manage venue contacts (ADR 0049). Staff never answer for a venue. Every
 * change writes audit_log, never the address itself.
 */
@Injectable()
export class VendorAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: VendorBookings,
  ) {}

  private audit(tx: Tx, actor: User, action: string, vendorId: string, metadata: object) {
    return tx.auditLogEntry.create({
      data: {
        actorId: actor.id,
        action,
        subjectType: 'vendor',
        subjectId: vendorId,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }

  async list(q: string | undefined, cursor: string | undefined) {
    const rows = await this.prisma.vendor.findMany({
      where: q ? { name: { contains: q, mode: 'insensitive' } } : {},
      orderBy: { id: 'asc' },
      take: PAGE + 1,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      include: {
        venues: { select: { id: true, name: true } },
        bookings: { select: { flaggedAt: true, sendFailedAt: true } },
      },
    });
    const items = await Promise.all(rows.slice(0, PAGE).map((v) => this.toDto(v)));
    return { items, nextCursor: rows.length > PAGE ? rows[PAGE - 1]!.id : null };
  }

  private async toDto(
    v: Prisma.VendorGetPayload<{
      include: {
        venues: { select: { id: true; name: true } };
        bookings: { select: { flaggedAt: true; sendFailedAt: true } };
      };
    }>,
  ) {
    const failures = v.bookings.map((b) => b.sendFailedAt?.getTime() ?? 0).filter((n) => n > 0);
    const optedOut = v.contactEmail
      ? !!(await this.prisma.vendorEmailOptOut.findUnique({
          where: { emailHash: emailHash(v.contactEmail) },
        }))
      : false;
    return {
      id: v.id,
      name: v.name,
      status: v.status,
      contactEmail: v.contactEmail,
      checkMethod: v.checkMethod,
      checkNote: v.checkNote,
      checkedAt: v.checkedAt.toISOString(),
      venues: v.venues,
      flags: v.bookings.filter((b) => b.flaggedAt).length,
      lastSendFailureAt: failures.length ? new Date(Math.max(...failures)).toISOString() : null,
      optedOut,
    };
  }

  private async byId(id: string) {
    const v = await this.prisma.vendor.findUnique({
      where: { id },
      include: {
        venues: { select: { id: true, name: true } },
        bookings: { select: { flaggedAt: true, sendFailedAt: true } },
      },
    });
    if (!v) throw new NotFoundException({ code: 'vendor_not_found' });
    return this.toDto(v);
  }

  /** Venues being linked must exist, be public and belong to no other vendor. */
  private async assertLinkable(tx: Tx, venueIds: string[], vendorId: string | null) {
    const venues = await tx.venue.findMany({ where: { id: { in: venueIds } } });
    if (venues.length !== new Set(venueIds).size) {
      throw new NotFoundException({ code: 'venue_not_found' });
    }
    if (venues.some((v) => !v.isPublicPlace)) {
      throw new BadRequestException({ code: 'venue_not_public' });
    }
    if (venues.some((v) => v.vendorId && v.vendorId !== vendorId)) {
      throw new ConflictException({ code: 'venue_has_vendor' });
    }
  }

  async create(actor: User, input: VendorCreate) {
    const id = await this.prisma.$transaction(async (tx) => {
      await this.assertLinkable(tx, input.venueIds, null);
      const vendor = await tx.vendor.create({
        data: {
          name: input.name,
          contactEmail: input.contactEmail,
          checkMethod: input.checkMethod,
          checkNote: input.checkNote,
          checkedAt: new Date(),
          checkedByUserId: actor.id,
        },
      });
      await tx.venue.updateMany({
        where: { id: { in: input.venueIds } },
        data: { vendorId: vendor.id },
      });
      await this.audit(tx, actor, 'vendor.created', vendor.id, {
        venues: input.venueIds.length,
        checkMethod: input.checkMethod,
      });
      return vendor.id;
    });
    return this.byId(id);
  }

  async update(actor: User, id: string, input: VendorUpdate, now = new Date()) {
    let contactChanged = false;
    await this.prisma.$transaction(async (tx) => {
      // Event rows first, by id, then the vendor row (the lock order in vendor-bookings.ts).
      const active = await tx.vendorBooking.findMany({
        where: { vendorId: id, status: { in: [...ACTIVE_STATUSES] } },
        select: { eventId: true },
      });
      await lockEvents(
        tx,
        active.map((a) => a.eventId),
      );
      await tx.$queryRaw`SELECT id FROM vendors WHERE id = ${id}::uuid FOR UPDATE`;
      const vendor = await tx.vendor.findUnique({ where: { id }, include: { venues: true } });
      if (!vendor) throw new NotFoundException({ code: 'vendor_not_found' });

      contactChanged =
        input.contactEmail !== undefined &&
        (input.contactEmail ?? '').toLowerCase() !== (vendor.contactEmail ?? '').toLowerCase();
      if (contactChanged && input.contactEmail && !(input.checkMethod && input.checkNote)) {
        throw new BadRequestException({ code: 'check_required' });
      }

      if (input.venueIds) {
        const removed = vendor.venues.map((v) => v.id).filter((v) => !input.venueIds!.includes(v));
        if (removed.length) {
          const busy = await tx.vendorBooking.count({
            where: { venueId: { in: removed }, ...activeAndUpcoming(now) },
          });
          if (busy) throw new ConflictException({ code: 'venue_has_bookings' });
        }
        await this.assertLinkable(tx, input.venueIds, id);
        await tx.venue.updateMany({ where: { id: { in: removed } }, data: { vendorId: null } });
        await tx.venue.updateMany({
          where: { id: { in: input.venueIds } },
          data: { vendorId: id },
        });
      }

      const updated = await tx.vendor.update({
        where: { id },
        data: {
          name: input.name,
          status: input.status,
          ...(contactChanged && {
            contactEmail: input.contactEmail,
            checkMethod: input.checkMethod ?? vendor.checkMethod,
            checkNote: input.checkNote ?? vendor.checkNote,
            checkedAt: now,
            checkedByUserId: actor.id,
          }),
        },
      });

      if (contactChanged) {
        await this.audit(tx, actor, 'vendor.contact_changed', id, {
          checkMethod: updated.checkMethod,
          cleared: !input.contactEmail,
        });
        await this.contactMoved(tx, id, now);
      }
      if (input.status && input.status !== vendor.status) {
        await this.audit(tx, actor, 'vendor.status_changed', id, {
          from: vendor.status,
          to: input.status,
        });
        if (input.status === 'suspended') await this.suspended(tx, id, now);
      }
    });
    return { vendor: await this.byId(id), contactChanged };
  }

  /** New address: live links go, open requests go again to it as a new revision. */
  private async contactMoved(tx: Tx, vendorId: string, now: Date) {
    const rows = await tx.vendorBooking.findMany({
      where: { vendorId, status: { in: [...ACTIVE_STATUSES] } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const { id } of rows) {
      const b = await this.bookings.lockBooking(tx, id);
      if (!b) continue;
      if (b.status !== 'requested') {
        await tx.vendorBookingLink.updateMany({
          where: { bookingId: b.id, revokedAt: null },
          data: { revokedAt: now },
        });
        continue;
      }
      const event = await tx.event.findUniqueOrThrow({ where: { id: b.eventId } });
      const respondBy = answerBy(now, event.startsAt, goNoGoFor(event));
      // The new address gets the same checks the first ask had: usable, not opted
      // out, the host not muted for this vendor, not the host's own address.
      if (!respondBy || !(await this.bookings.hostMayAskAgain(tx, b))) {
        await this.bookings.apply(
          tx,
          b,
          { kind: 'end', reason: 'wrong_contact', tellVenue: false, hostNotice: 'closed_by_staff' },
          now,
        );
        continue;
      }
      // Always a new revision: links for the old address must show `changed`.
      await this.bookings.reask(tx, b, { revision: b.revision + 1, askAt: now, respondBy });
    }
  }

  /** Suspended: every active booking still to come closes and its host is told. Past ones stand. */
  private async suspended(tx: Tx, vendorId: string, now: Date) {
    const rows = await tx.vendorBooking.findMany({
      where: { vendorId, ...activeAndUpcoming(now) },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const { id } of rows) {
      const b = await this.bookings.lockBooking(tx, id);
      if (!b) continue;
      await this.bookings.apply(
        tx,
        b,
        {
          kind: 'end',
          reason: 'vendor_suspended',
          tellVenue: false,
          hostNotice: 'closed_by_staff',
        },
        now,
      );
    }
  }
}
