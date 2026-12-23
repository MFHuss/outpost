// The words on a plan card (ADR 0062), kept free of React Native so they are unit-tested.
// Mirrors apps/web's event-card.tsx and event-summary-card.tsx. Everything is real, and a line
// with nothing to say is left out.
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { formatInZone, todayIn, weekDays } from '@outpost/validation';
import { badgeFor, isJoinableNow } from './event-state';
import { money } from './money';
import { isFinal, myPaymentKey } from './payment-words';

type Summary = Schemas['EventSummaryDto'];

const TIME = { hour: 'numeric', minute: '2-digit' } as const;
const SHORT_DATE = { weekday: 'short', month: 'short', day: 'numeric' } as const;

export interface PlanCardOptions {
  /** The card stands outside a list grouped by day, so its time says the date too. */
  showDate?: boolean;
  /** Replaces the time and place line, e.g. "On now, until 2:00 a.m.". */
  when?: string;
  /** Why it is here, e.g. "Popular in Calgary this week". */
  reason?: string | null;
}

/** "Thu, 7:00 p.m." this week, "Thu, May 27, 7:00 p.m." after it, or null once it has passed. */
function deadline(at: string | null | undefined, timeZone: string, now: Date): string | null {
  if (!at || new Date(at) <= now) return null;
  const thisWeek = weekDays(now).includes(todayIn(timeZone, new Date(at)));
  return t('planCard.dateTime', {
    date: formatInZone(at, timeZone, thisWeek ? { weekday: 'short' } : SHORT_DATE),
    time: formatInZone(at, timeZone, TIME),
  });
}

/** The lines as one text for a screen reader, each ending in a full stop. */
export function spoken(lines: (string | null | undefined | false)[]): string {
  return lines
    .filter((line): line is string => !!line)
    .map((line) => (/[.!?]$/.test(line) ? line : `${line}.`))
    .join(' ');
}

export function planCard(
  event: Summary,
  { showDate = false, when, reason }: PlanCardOptions = {},
  now = new Date(),
) {
  const { timezone, spots, price, placeName: place, placePrivate } = event;
  const part = (opts: Intl.DateTimeFormatOptions) =>
    formatInZone(event.startsAtLocal, timezone, opts);
  const time = part(TIME);
  const day = part({ weekday: 'long' });
  const joinable = isJoinableNow(event, now);
  const hosting = event.viewer.role === 'host';
  const badge = badgeFor(event, now);
  const needed = Math.max(spots.min - spots.taken, 0);

  const fullTime = showDate ? t('planCard.dateTime', { date: part(SHORT_DATE), time }) : time;
  const whenLine =
    when ??
    (place
      ? t(placePrivate ? 'planCard.timeNear' : 'planCard.timeAt', { time: fullTime, place })
      : joinable
        ? t('planCard.timePlaceHidden', { time: fullTime })
        : fullTime);

  // Who it's from. "Is hosting" is only true of a plan that is still to come.
  const host = event.host.displayName;
  const from = event.community
    ? { name: event.community.name, line: event.community.name, url: null, community: true }
    : hosting
      ? null
      : {
          name: host,
          line: t(joinable ? 'planCard.isHosting' : 'event.hostedBy', { name: host }),
          url: event.host.avatarUrl ?? null,
          community: false,
        };

  const count = { count: spots.taken, max: spots.max };
  const meta = [
    price
      ? t('planCard.metaPaid', { ...count, price: money(price.allInCents, price.currency, true) })
      : t('planCard.metaFree', count),
    // Only a paid plan has a waitlist, and only someone without a place is offered it.
    joinable && spots.open <= 0 && `${t(!price || badge ? 'event.fullFree' : 'event.full')}.`,
    joinable &&
      !price &&
      !hosting &&
      spots.min > 1 &&
      needed > 0 &&
      t('planCard.hopingFor', { name: host, min: spots.min }),
  ]
    .filter(Boolean)
    .join(' ');

  // Whether a paid plan happens. A free one goes ahead whatever the numbers.
  const undecided = !!price && joinable && event.status === 'open';
  const decidedAt = deadline(price?.goNoGoAt, timezone, now);
  let fate: { line: string; tone: 'signal' | 'accent' | 'default' } | null = null;
  if (price && joinable && event.status === 'confirmed') {
    fate = { line: t('event.happening'), tone: 'accent' };
  } else if (undecided && needed > 0) {
    if (decidedAt)
      fate = {
        line: t('planCard.happensIf', { count: needed, when: decidedAt }),
        tone: 'signal',
      };
    else if (!price.goNoGoAt) fate = { line: t('event.needed', { count: needed }), tone: 'signal' };
  } else if (undecided && decidedAt) {
    fate = { line: t('planCard.enoughIn', { when: decidedAt }), tone: 'default' };
  }

  const [firstFriend] = event.friendsGoing;
  const friends = firstFriend
    ? t('event.friendsGoing', {
        name: firstFriend.displayName,
        count: event.friendsGoing.length - 1,
      })
    : null;

  // The viewer's own payment, when there is something to say (the API sends null for hosts).
  const payKey = price
    ? myPaymentKey(event.viewer.paymentState, isFinal(event, now), event.viewer.paymentChecking)
    : null;
  const paymentNote = payKey ? t(payKey) : null;
  // Not promised while a payment of theirs is still being checked: nobody knows yet.
  const promises = undecided && !hosting && !event.viewer.paymentChecking;
  const chargeNotice = promises ? t('event.chargeNotice') : null;

  return {
    time,
    badge,
    from,
    whenLine,
    /** The when line is orange while it still matters. */
    ahead: joinable || !!when,
    meta,
    fate,
    friends,
    tags: event.tags.filter((tag) => tag.category !== 'activity').slice(0, 3),
    paymentNote,
    chargeNotice,
    /** Under the big time when there is no photo. */
    dayLine: place ? t(placePrivate ? 'planCard.dayNear' : 'planCard.dayAt', { day, place }) : day,
    label: spoken([
      event.title,
      badge?.label,
      whenLine,
      from?.line,
      meta,
      fate?.line,
      friends,
      reason,
      paymentNote,
      chargeNotice,
    ]),
  };
}
