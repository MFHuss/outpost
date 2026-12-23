import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { EventCard, type EventCardProps } from './event-card';
import { eventDay } from '@/lib/format';
import { isJoinableNow, isOverStatus } from '@/lib/event-status';
import { isFinal, myPaymentKey } from '@/lib/payment-words';

type Summary = Schemas['EventSummaryDto'];

/** The status line a person most needs about their relationship to an event. */
export function badgeFor(e: Summary, now = new Date()): EventCardProps['badge'] {
  if (e.status === 'cancelled_by_host') return { label: t('event.cancelled'), tone: 'muted' };
  // Go/no-go said no. People stay `going` on the row, but nothing is happening.
  if (e.status === 'not_happening') return { label: t('plans.notHappening'), tone: 'muted' };
  if (e.status === 'draft') return { label: t('plans.draft'), tone: 'muted' };
  if (e.viewer.role === 'host') return { label: t('event.youreHosting'), tone: 'muted' };
  const status = e.viewer.participationStatus;
  if (!status || status === 'declined' || status === 'cancelled') return undefined;
  // Once it has ended no "in", "waitlisted" or "waiting for the host" is still true. A spot
  // still `going` was never paid for (OQ-21), so only `wasThere` says they went.
  if (isOverStatus(e.status) || new Date(e.endsAt) <= now) {
    return e.viewer.wasThere
      ? { label: t('plans.went'), tone: 'success' }
      : { label: t('plans.ended'), tone: 'muted' };
  }
  if (status === 'going' || status === 'attended') {
    return { label: t('event.youreIn'), tone: 'success' };
  }
  // `open` counts the spot held for this viewer's own offer, which lasts two hours: say so.
  if (status === 'waitlisted') {
    return e.spots.open > 0
      ? { label: t('plans.spotOpened'), tone: 'success' }
      : { label: t('pay.onWaitlist'), tone: 'muted' };
  }
  return { label: t('plans.requested'), tone: 'muted' };
}

/** The viewer's own payment, when there is something to say (the API sends null for hosts). */
export function paymentNote(e: Summary, now = new Date()): string | null {
  const key = myPaymentKey(e.viewer.paymentState, isFinal(e, now), e.viewer.paymentChecking);
  return key ? t(key) : null;
}

/** The host's note comes with a later API release, so it may not be there. */
const hostNote = (e: Summary) => (e as Summary & { hostNote?: string | null }).hostNote;

/** A plan from the API as a card. The lists below use the photo card. */
export function EventSummaryCard({
  event,
  variant,
  showDate = true,
  showNote = false,
  showTags,
  when,
  reason,
  action,
  brief,
  now = new Date(),
}: {
  event: Summary;
  /** Off where the list is already grouped by day. */
  showDate?: boolean;
  /** Show the host's note, if there is one. At most two notes on a screen. */
  showNote?: boolean;
  now?: Date;
} & Pick<EventCardProps, 'variant' | 'showTags' | 'when' | 'reason' | 'action' | 'brief'>) {
  const note = hostNote(event);
  return (
    <EventCard
      variant={variant}
      href={`/e/${event.slug}`}
      title={event.title}
      startsAt={event.startsAtLocal}
      timeZone={event.timezone}
      showDate={showDate}
      when={when}
      place={event.placeName}
      placePrivate={event.placePrivate}
      host={person(event.host)}
      hosting={event.viewer.role === 'host'}
      community={event.community?.name}
      spots={event.spots}
      priceCents={event.price?.allInCents ?? null}
      currency={event.price?.currency}
      goNoGoAt={event.price?.goNoGoAt}
      stage={
        !isJoinableNow(event, now) ? 'closed' : event.status === 'confirmed' ? 'confirmed' : 'open'
      }
      tags={event.tags.filter((tag) => tag.category !== 'activity').map((tag) => tag.label)}
      showTags={showTags}
      badge={badgeFor(event, now)}
      paymentNote={paymentNote(event, now)}
      brief={brief}
      noChargeLine={!event.viewer.paymentChecking}
      coverUrl={event.coverUrl}
      note={showNote && note ? { text: note, by: event.host.displayName } : null}
      friendsGoing={event.friendsGoing.map(person)}
      reason={reason}
      action={action}
      now={now}
    />
  );
}

const person = (p: Summary['host']) => ({
  name: p.displayName,
  avatarUrl: p.avatarUrl ?? undefined,
});

/** Cards in one or two columns. `showDate` is off inside a day. */
export function EventList({ events, showDate = true }: { events: Summary[]; showDate?: boolean }) {
  return (
    // grid-cols-1 and min-w-0 let a card be narrower than its longest line (320px screens).
    <ul className="grid grid-cols-1 gap-x-5 gap-y-9 sm:grid-cols-2">
      {events.map((e) => (
        <li key={e.id} className="flex min-w-0">
          <EventSummaryCard event={e} showDate={showDate} />
        </li>
      ))}
    </ul>
  );
}

/**
 * Plans by day: each day is a heading with its cards under it, so the cards leave the date
 * out. Events arrive soonest first, so days come out in order. `dayHeading` is h2 where the
 * list sits straight under the page title, h3 inside a section with its own heading.
 */
export function EventBoard({
  events,
  dayHeading: DayHeading = 'h3',
}: {
  events: Summary[];
  dayHeading?: 'h2' | 'h3';
}) {
  const days: { day: string; events: Summary[] }[] = [];
  for (const e of events) {
    const day = eventDay(e.startsAtLocal, e.timezone);
    const last = days.at(-1);
    if (last?.day === day) last.events.push(e);
    else days.push({ day, events: [e] });
  }
  return (
    <div className="flex flex-col gap-10">
      {days.map((d) => (
        <section key={d.day} className="flex flex-col gap-4">
          <DayHeading className="text-lg font-bold text-text">{d.day}</DayHeading>
          <EventList events={d.events} showDate={false} />
        </section>
      ))}
    </div>
  );
}
