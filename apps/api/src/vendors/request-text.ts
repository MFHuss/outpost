import { createHash } from 'node:crypto';
import { t } from '@outpost/i18n';
import { containsLink, formatInZone } from '@outpost/validation';

/** Everything a request says. Shared by the email and the host's preview, so both read the same. */
export interface RequestFacts {
  venueName: string;
  hostName: string;
  eventTitle: string;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  partyMin: number;
  partyMax: number;
  /** committed count plus hosts, read when the text is built. Never called final. */
  peopleSoFar: number;
  hostNote: string | null;
  /** Only when the host chose to share it. */
  hostEmail: string | null;
  respondBy: Date;
  /** Paid events still before go/no-go. */
  goNoGoAt: Date | null;
  revision: number;
  reminder?: boolean;
}

/** A missing title (staff removed the event) or one that looks like a link reads "an event". */
export function shownTitle(title: string): string {
  return !title.trim() || containsLink(title) ? t('venueEmail.anEvent') : title;
}

/** sha256 of the name as a venue email shows it, to tell what the venue was last sent. */
export function titleHash(title: string): string {
  return createHash('sha256').update(shownTitle(title)).digest('hex');
}

export function sizeText(min: number, max: number): string {
  return min === max ? String(max) : t('venueEmail.sizeRange', { min, max });
}

/** "Sat, Jan 16" */
export function dayShort(at: Date, timezone: string): string {
  return formatInZone(at, timezone, { weekday: 'short', month: 'short', day: 'numeric' });
}

/** "Saturday, January 16, 6:30 p.m." */
export function longWhen(at: Date, timezone: string): string {
  return formatInZone(at, timezone, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function endText(start: Date, end: Date, timezone: string): string {
  const sameDay = dayShort(start, timezone) === dayShort(end, timezone);
  return sameDay
    ? formatInZone(end, timezone, { hour: 'numeric', minute: '2-digit' })
    : longWhen(end, timezone);
}

/**
 * The request as plain lines. `body` comes before the answer buttons, `tail`
 * after them. No value is trusted as HTML; vendor-email.ts escapes everything.
 */
export function requestText(f: RequestFacts): { subject: string; body: string[]; tail: string[] } {
  const size = sizeText(f.partyMin, f.partyMax);
  const day = dayShort(f.startsAt, f.timezone);
  const by = longWhen(f.respondBy, f.timezone);
  const subjectKey = f.reminder
    ? 'venueEmail.subjectReminder'
    : f.revision > 1
      ? 'venueEmail.subjectChanged'
      : 'venueEmail.subject';
  const host = f.hostName;
  const body = [
    t('venueEmail.hello', { venue: f.venueName }),
    ...(f.reminder ? [t('venueEmail.reminderIntro', { by })] : []),
    f.revision > 1 ? t('venueEmail.introChanged', { host }) : t('venueEmail.intro', { host }),
    t('venueEmail.event', { title: shownTitle(f.eventTitle) }),
    t('venueEmail.when', {
      start: longWhen(f.startsAt, f.timezone),
      end: endText(f.startsAt, f.endsAt, f.timezone),
    }),
    t('venueEmail.group', { size }),
    t('venueEmail.soFar', { count: f.peopleSoFar }),
    ...(f.hostNote ? [t('venueEmail.hostNote', { host, note: f.hostNote })] : []),
    ...(f.hostEmail ? [t('venueEmail.hostEmail', { host, email: f.hostEmail })] : []),
    t('venueEmail.answerBy', { by }),
    ...(f.goNoGoAt ? [t('venueEmail.paid', { goNoGo: longWhen(f.goNoGoAt, f.timezone) })] : []),
  ];
  const tail = [
    t('venueEmail.lookFirst'),
    f.hostEmail ? t('venueEmail.costShared', { host }) : t('venueEmail.costNotShared'),
  ];
  return { subject: t(subjectKey, { size, day }), body, tail };
}
