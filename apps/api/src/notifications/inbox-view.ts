import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService, Tx } from '../prisma/prisma.service.js';
import type { NotificationPayload, StoredPayload } from './notifications.service.js';

type Client = Tx | PrismaService;

/** What a person's inbox leaves out while blocks stand, in either direction. */
export interface InboxBlocks {
  people: Set<string>;
  /** Ids of the person's rows that are not shown, nor counted as unread. */
  hidden: string[];
}

/**
 * The inbox side of a block (OQ-3: it hides two people from each other
 * everywhere). Not shown while it stands: a row that names the other person, and
 * a row about a plan they host. What stays:
 * - rows about money. The host's "a card couldn't be charged" loses the name;
 * - rows about a plan the person is still in: a paid spot and co-hosting outlive
 *   a block, and a plan they went to stays under Past.
 * Nothing is deleted, so lifting the block shows the rows again, and "told once
 * per pair" (Notifier.alreadyTold) still holds.
 */
export async function inboxBlocks(client: Client, userId: string): Promise<InboxBlocks> {
  const blocks = await client.block.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  if (!blocks.length) return { people: new Set(), hidden: [] };
  const ids = blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId));
  const rows = await client.$queryRaw<{ id: string }[]>`
    SELECT n.id FROM notifications n
    WHERE n.user_id = ${userId}::uuid
      AND ((n.kind <> 'payment_host_shortfall'
          AND n.payload->>'personId' IN (${Prisma.join(ids)}))
        OR (n.kind NOT LIKE 'payment\\_%' AND EXISTS (
          SELECT 1 FROM events e
          WHERE e.host_user_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
            AND (e.id::text = n.payload->>'eventId' OR e.slug = n.payload->>'eventSlug')
            AND NOT EXISTS (
              SELECT 1 FROM event_cohosts c WHERE c.event_id = e.id AND c.user_id = n.user_id)
            AND NOT EXISTS (
              SELECT 1 FROM participations p
              WHERE p.event_id = e.id AND p.user_id = n.user_id
                AND (p.status IN ('going', 'attended') OR p.payment_state IS NOT NULL)))))`;
  return { people: new Set(ids), hidden: rows.map((r) => r.id) };
}

/** What decides how a stored row is shown to its owner now. */
export interface InboxView {
  /** Slugs and ids of events staff removed (ADR 0056). */
  removed: Set<string>;
  /** Slugs of events whose host is in a block with the person: their pages are a 404. */
  closed: Set<string>;
  /** Everyone in a block with the person. */
  blocked: Set<string>;
}

/**
 * The events whose rows show differently: those staff removed, and those of a host
 * in a block with the person, whose page is a 404 for them (not for a co-host).
 */
export function shownDifferently(userId: string, blocked: Set<string>): Prisma.EventWhereInput {
  return {
    OR: [
      { removedAt: { not: null } },
      { hostUserId: { in: [...blocked] }, cohosts: { none: { userId } } },
    ],
  };
}

/** What `inboxPayload` needs, from the events `shownDifferently` found. */
export function inboxView(
  events: { id: string; slug: string; removedAt: Date | null }[],
  blocked: Set<string>,
): InboxView {
  return {
    removed: new Set(events.filter((e) => e.removedAt).flatMap((e) => [e.slug, e.id])),
    closed: new Set(events.filter((e) => !e.removedAt).map((e) => e.slug)),
    blocked,
  };
}

/**
 * A stored payload as the inbox shows it: without the ids it is never sent with,
 * with a removed event's text replaced (ADR 0056), and across a block without the
 * other person's name or a link to their event. The data export uses the same
 * view (ADR 0051).
 */
export function inboxPayload(
  { personId, eventId, ...p }: StoredPayload,
  view: InboxView,
): NotificationPayload {
  const { removed, closed, blocked } = view;
  if ((p.eventSlug && removed.has(p.eventSlug)) || (eventId && removed.has(eventId))) {
    return { eventRemoved: true };
  }
  const shown = { ...p };
  if (personId && blocked.has(personId)) {
    delete shown.personName;
    delete shown.personUsername;
  }
  if (shown.eventSlug && closed.has(shown.eventSlug)) delete shown.eventSlug;
  return shown;
}
