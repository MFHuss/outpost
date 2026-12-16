// Control actions for the venue request tests (ADR 0049), merged into stack.mjs's
// `actions`. Like the rest of the control server they listen on 127.0.0.1 in the
// browser suite's own process only: no API route, nothing deployed can reach them.
//
// Why they exist: staff link a venue to a vendor, and the worker mints the venue's
// link with a random token that only the email holds. The tests need their own
// place (a place has at most one vendor, and the shared seeded one is used by
// every other spec), and a link whose token they know.
import { randomUUID } from 'node:crypto';

/** @param {{ prisma: any, hashToken: (t: string) => string, emailHash: (e: string) => string, env: { VENUE_REQUESTS: 'on' | 'off' } }} deps */
export function venueActions({ prisma, hashToken, emailHash, env }) {
  return {
    /**
     * { on } Turns VENUE_REQUESTS on or off in this process; the API reads it on
     * every request. Only for tests in venue-requests.spec.ts, which run in order
     * (no other spec touches venues), and each turns it back on when done.
     */
    async 'venue-requests'({ on }) {
      env.VENUE_REQUESTS = on ? 'on' : 'off';
      return {};
    },
    /**
     * { name } A new public place, copied from a seeded one (city, point, address),
     * with its own name and place id, so the place search finds it.
     */
    async 'venue-place'({ name }) {
      const id = randomUUID();
      const n = await prisma.$executeRaw`
        INSERT INTO venues (id, name, address, city_id, location, google_place_id, is_public_place)
        SELECT ${id}::uuid, ${name}, address, city_id, location, ${`e2e-${id}`}, true
        FROM venues WHERE is_public_place AND google_place_id IS NOT NULL AND vendor_id IS NULL
        ORDER BY created_at LIMIT 1`;
      if (n !== 1) throw new Error('no seeded venue to copy');
      return { id, name };
    },
    /** { venueId, name, email } A vendor staff have checked, linked to the place. */
    async 'venue-vendor'({ venueId, name, email }) {
      const vendor = await prisma.vendor.create({
        data: {
          name,
          contactEmail: email,
          checkMethod: 'phone_callback',
          checkedAt: new Date(),
          checkNote: 'Browser test set-up',
        },
      });
      await prisma.venue.update({ where: { id: venueId }, data: { vendorId: vendor.id } });
      return { id: vendor.id };
    },
    /**
     * { eventId, token, purpose?, expiresInHours? } A link row for the event's latest
     * request, at its current revision, for a token the test made. The row is what
     * the worker's VendorLinks.mint writes; only the token is the test's.
     */
    async 'venue-link'({ eventId, token, purpose = 'answer', expiresInHours }) {
      const b = await prisma.vendorBooking.findFirstOrThrow({
        where: { eventId },
        orderBy: { createdAt: 'desc' },
        include: { vendor: true },
      });
      const expiresAt =
        expiresInHours === undefined
          ? purpose === 'answer'
            ? b.respondBy
            : b.startsAt
          : new Date(Date.now() + expiresInHours * 3600e3);
      await prisma.vendorBookingLink.create({
        data: {
          bookingId: b.id,
          revision: b.revision,
          purpose,
          tokenHash: hashToken(token),
          contactHash: emailHash(b.vendor.contactEmail ?? ''),
          expiresAt,
        },
      });
      return { bookingId: b.id, status: b.status };
    },
    /** { eventId } The latest request's status, straight from the database. */
    async 'venue-booking'({ eventId }) {
      const b = await prisma.vendorBooking.findFirstOrThrow({
        where: { eventId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true, answeredAt: true, sentAt: true },
      });
      return b;
    },
    /** { email, role } Staff role for a person (roles live in the database, ADR 0004). */
    async 'grant-role'({ email, role }) {
      const user = await prisma.user.findFirstOrThrow({ where: { email } });
      await prisma.userRole.upsert({
        where: { userId_role: { userId: user.id, role } },
        create: { userId: user.id, role },
        update: {},
      });
      return {};
    },
    /** { eventId, email } Makes a person a co-host (no product route sets one yet). */
    async cohost({ eventId, email }) {
      const user = await prisma.user.findFirstOrThrow({ where: { email } });
      await prisma.eventCohost.create({ data: { eventId, userId: user.id } });
      return {};
    },
  };
}
