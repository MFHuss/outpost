import { t } from '@outpost/i18n';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PushMessage } from './push.js';

/**
 * Whether the event carries any tag marked sensitive (culture, faith, identity and
 * language tags, ADR 0008). One query on event_tags joined to tags.
 */
export async function eventHasSensitiveTag(
  prisma: Pick<PrismaService, 'eventTag'>,
  eventId: string,
): Promise<boolean> {
  const hit = await prisma.eventTag.findFirst({
    where: { eventId, tag: { isSensitive: true } },
    select: { eventId: true },
  });
  return hit !== null;
}

/**
 * The lock screen text for a push about an event with a sensitive tag (mobile review
 * MOB-7, OQ-15): no event title and no person's name. The path is kept, so a tap still
 * opens the event. The inbox row and the email are not changed by this.
 *
 * Any push kind that names an event must pass through this rule, including the
 * paid-event kinds added by the payments work.
 */
export function genericEventPush(path: string): PushMessage {
  return { title: t('push.genericTitle'), body: t('push.genericEventBody'), path };
}
