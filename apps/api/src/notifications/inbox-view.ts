import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService, Tx } from '../prisma/prisma.service.js';
import type {
  NotificationKind,
  NotificationPayload,
  StoredPayload,
} from './notifications.service.js';

type Client = Tx | PrismaService;

/*
 * One rule for a person the viewer can't see: they are in a block with the
 * viewer, either way, or their account isn't active. Their profile is the same
 * 404 in each case (PeopleService.target), so the inbox, its unread count and the
 * data export show the same rows and names too (D002 review).
 *
 * Not shown: a row that names such a person, and a row about a plan they host.
 * What stays:
 * - rows about money. The host's "a card couldn't be charged" loses the name;
 * - rows about a plan the viewer is still in (a paid spot and a plan they went to
 *   outlive a block);
 * - requests to join, with the name, unless the viewer did the blocking: the
 *   host can block the person back from there (D002).
 * A row that stays keeps the link to its plan, unless the page is a 404 for the
 * viewer (mayViewEvent): across a block with the host, except for a co-host. The
 * plans of a suspended or deleted host still open, so their rows still link, and a
 * cancelled one reads like any other.
 * Nothing is deleted, so the rows are back once the block is lifted, and "told
 * once per pair" (Notifier.alreadyTold) still holds.
 *
 * Each condition is asked by index, for a page only until it is full, and for the
 * unread count once per person and event, not once per row (`unreadInInbox`).
 */

/** What the rule reads from a stored payload, as text: who the row names and its event. */
const KEYS = Prisma.sql`
  payload->>'personId' AS person_id, payload->>'eventId' AS event_id, payload->>'eventSlug' AS slug`;

/** A stored id as a uuid, or null: a malformed one must not fail the whole inbox. */
const asId = (column: 'person_id' | 'event_id') => {
  const value = Prisma.raw(`k.${column}`);
  return Prisma.sql`CASE WHEN ${value} ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN ${value}::uuid END`;
};

/** `KEYS` ready to look up; `EVENT_BY_SLUG` finds the event of a row that has only its slug. */
const ABOUT = Prisma.sql`${asId('person_id')} AS person, COALESCE(${asId('event_id')}, s.id) AS event`;
const EVENT_BY_SLUG = Prisma.sql`LEFT JOIN events s ON s.slug = k.slug AND k.event_id IS NULL`;

const viewerBlocked = (userId: string) =>
  Prisma.sql`u.id IN (SELECT blocked_id FROM blocks WHERE blocker_id = ${userId}::uuid)`;

/** Whether the viewer and the account `u` are in a block, either way. */
const inBlock = (userId: string) => Prisma.sql`(${viewerBlocked(userId)}
  OR u.id IN (SELECT blocker_id FROM blocks WHERE blocked_id = ${userId}::uuid))`;

/** Whether the viewer can't see the account `u`, whatever the reason. */
const unseen = (userId: string) => Prisma.sql`(u.status <> 'active' OR ${inBlock(userId)})`;

/** The event a row (`n`) is about, when `host` is true of its host (`u`) and the viewer doesn't host it with them. */
const eventHostedBy = (userId: string, host: Prisma.Sql) => Prisma.sql`
  FROM events e JOIN users u ON u.id = e.host_user_id
  WHERE e.id = n.event AND e.host_user_id <> ${userId}::uuid AND ${host}
    AND NOT EXISTS (SELECT 1 FROM event_cohosts c
      WHERE c.event_id = e.id AND c.user_id = ${userId}::uuid)`;

/** Whether the inbox shows `n`: one of this person's rows, or several alike, with its `ABOUT`. */
const shown = (userId: string) => Prisma.sql`
  NOT EXISTS (SELECT 1 FROM users u
    WHERE u.id = n.person AND n.kind <> 'payment_host_shortfall'
      AND CASE WHEN n.kind IN ('join_request', 'community_request')
        THEN ${viewerBlocked(userId)} ELSE ${unseen(userId)} END)
  AND NOT EXISTS (SELECT 1 ${eventHostedBy(userId, unseen(userId))}
    AND n.kind NOT LIKE 'payment\\_%'
    AND NOT EXISTS (SELECT 1 FROM participations p
      WHERE p.event_id = e.id AND p.user_id = ${userId}::uuid
        AND (p.status IN ('going', 'attended', 'requested', 'waitlisted')
          OR p.payment_state IS NOT NULL)))`;

/** How many unread rows the inbox shows. */
export async function unreadInInbox(client: Client, userId: string): Promise<number> {
  const [row] = await client.$queryRaw<{ count: number }[]>`
    SELECT COALESCE(sum(n.alike), 0)::int AS count
    FROM (SELECT k.kind, k.alike, ${ABOUT} FROM (
      SELECT kind, ${KEYS}, count(*) AS alike FROM notifications
      WHERE user_id = ${userId}::uuid AND read_at IS NULL
      GROUP BY 1, 2, 3, 4) k ${EVENT_BY_SLUG}) n
    WHERE ${shown(userId)}`;
  return row!.count;
}

/** Marks the unread rows the inbox shows as read, or only those of `ids`. */
export async function markInboxRead(client: Client, userId: string, ids?: string[]): Promise<void> {
  if (ids && !ids.length) return;
  await client.$executeRaw`
    UPDATE notifications SET read_at = now() WHERE id IN (
      SELECT n.id FROM (SELECT k.id, k.kind, ${ABOUT} FROM (
        SELECT id, kind, ${KEYS} FROM notifications
        WHERE user_id = ${userId}::uuid AND read_at IS NULL
          ${ids ? Prisma.sql`AND id = ANY(${ids}::uuid[])` : Prisma.empty}) k ${EVENT_BY_SLUG}) n
      WHERE ${shown(userId)})`;
}

export interface InboxRow {
  id: string;
  kind: NotificationKind;
  payload: NotificationPayload;
  readAt: Date | null;
  createdAt: Date;
}

/** This person's inbox, newest first, as the app shows it. The data export uses it too (ADR 0051). */
export async function inboxRows(
  client: Client,
  userId: string,
  { take, before }: { take: number; before?: Date },
): Promise<InboxRow[]> {
  const rows = await client.$queryRaw<
    (Omit<InboxRow, 'payload'> & {
      payload: StoredPayload;
      removed: boolean;
      closed: boolean;
      unnamed: boolean;
    })[]
  >`
    SELECT n.id, n.kind, n.payload, n.read_at AS "readAt", n.created_at AS "createdAt",
      EXISTS (SELECT 1 FROM events e WHERE e.id = n.event AND e.removed_at IS NOT NULL) AS removed,
      EXISTS (SELECT 1 ${eventHostedBy(userId, inBlock(userId))}) AS closed,
      (n.kind = 'payment_host_shortfall' AND EXISTS (
        SELECT 1 FROM users u WHERE u.id = n.person AND ${unseen(userId)})) AS unnamed
    FROM (SELECT * FROM (SELECT k.id, k.kind, k.payload, k.read_at, k.created_at, ${ABOUT} FROM (
        SELECT *, ${KEYS} FROM notifications
        WHERE user_id = ${userId}::uuid
          ${before ? Prisma.sql`AND created_at < ${before}` : Prisma.empty}) k ${EVENT_BY_SLUG}) n
      WHERE ${shown(userId)}
      ORDER BY n.created_at DESC, n.id DESC LIMIT ${take}) n
    ORDER BY n.created_at DESC, n.id DESC`;
  return rows.map(({ removed, closed: noPage, unnamed, payload, ...n }) => ({
    ...n,
    payload: shownPayload(payload, { removed, closed: noPage, unnamed }),
  }));
}

/**
 * A stored payload as its owner sees it: without the ids it is never sent with,
 * with a removed event's text replaced (ADR 0056), without a link to a page that
 * is closed to them, and without the name of someone they can't see.
 */
function shownPayload(
  { personId: _p, eventId: _e, ...payload }: StoredPayload,
  row: { removed: boolean; closed: boolean; unnamed: boolean },
): NotificationPayload {
  if (row.removed) return { eventRemoved: true };
  if (row.closed) delete payload.eventSlug;
  if (row.unnamed) {
    delete payload.personName;
    delete payload.personUsername;
  }
  return payload;
}
