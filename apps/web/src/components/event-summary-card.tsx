import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { EventCard, type EventCardProps } from './event-card';
import { eventDay } from '@/lib/format';
import { isJoinableNow, isOverStatus, showsNoChargeNotice } from '@/lib/event-status';
import { isFinal, myPaymentKey } from '@/lib/payment-words';

type Summary = Schemas['EventSummaryDto'];

/** The status line a person most needs about their relationship to an event. */
export function badgeFor(e: Summary, now = new Date()): EventCardProps['badge'] {
  if (e.status === 'cancelled_by_host') return { label: t('event.cancelled'), tone: 'muted' };
  // Go/no-go said no. People stay `going` on the row, but nothing is happening.
  if (e.status === 'not_happening') return { label: t('plans.notHappening'), tone: 'muted' };
  if (e.status === 'draft') return { label: t('plans.draft'), tone: 'muted' };
  if (e.viewer.role === 'host') return { label: t('event.youreHosting'), tone: 'accent' };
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
  if (status === 'waitlisted') return { label: t('pay.onWaitlist'), tone: 'muted' };
  return { label: t('plans.requested'), tone: 'muted' };
}

/** The viewer's own payment, when there is something to say (the API sends null for hosts). */
export function paymentNote(e: Summary, now = new Date()): string | null {
  const key = myPaymentKey(e.viewer.paymentState, isFinal(e, now), e.viewer.paymentChecking);
  return key ? t(key) : null;
}

export function EventSummaryCard({ event }: { event: Summary }) {
  return (
    <EventCard
      href={`/e/${event.slug}`}
      title={event.title}
      startsAt={event.startsAtLocal}
      timeZone={event.timezone}
      place={event.placeName ?? event.cityName}
      spots={event.spots}
      priceCents={event.price?.allInCents ?? null}
      currency={event.price?.currency}
      tags={event.tags
        .filter((tag) => tag.category !== 'activity')
        .slice(0, 3)
        .map((tag) => tag.label)}
      badge={badgeFor(event)}
      closed={!isJoinableNow(event)}
      chargeNotice={showsNoChargeNotice(event)}
      paymentNote={paymentNote(event)}
      coverUrl={event.coverUrl}
      community={event.community?.name}
      friendsGoing={event.friendsGoing.map((p) => ({
        name: p.displayName,
        avatarUrl: p.avatarUrl ?? undefined,
      }))}
    />
  );
}

export function EventList({ events }: { events: Summary[] }) {
  return (
    // grid-cols-1 and min-w-0 let a card be narrower than its longest line (320px screens).
    <ul className="grid grid-cols-1 gap-x-5 gap-y-7 pt-2 sm:grid-cols-2">
      {events.map((e) => (
        <li key={e.id} className="flex min-w-0">
          <EventSummaryCard event={e} />
        </li>
      ))}
    </ul>
  );
}

/**
 * The board, by day: each day gets a marker label, then its cards pinned in a grid.
 * Events arrive soonest first, so days come out in order. `dayHeading` is h2 where the
 * board sits straight under the page title, h3 inside a section with its own heading.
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
    <div className="flex flex-col gap-6">
      {days.map((d) => (
        <section key={d.day} className="flex flex-col gap-4">
          <DayHeading className="self-start rounded-sm bg-surface-muted px-2.5 py-0.5 text-lg font-bold text-text">
            {d.day}
          </DayHeading>
          <EventList events={d.events} />
        </section>
      ))}
    </div>
  );
}
