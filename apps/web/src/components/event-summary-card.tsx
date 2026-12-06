import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { EventCard, type EventCardProps } from './event-card';

type Summary = Schemas['EventSummaryDto'];

/** The status line a person most needs about their relationship to an event. */
export function badgeFor(e: Summary): EventCardProps['badge'] {
  if (e.status === 'cancelled_by_host') return { label: t('event.cancelled'), tone: 'muted' };
  if (e.status === 'draft') return { label: t('plans.draft'), tone: 'muted' };
  if (e.viewer.role === 'host') return { label: t('event.youreHosting'), tone: 'accent' };
  if (e.viewer.participationStatus === 'going')
    return { label: t('event.youreIn'), tone: 'success' };
  if (e.viewer.participationStatus === 'requested') {
    return { label: t('plans.requested'), tone: 'muted' };
  }
  return undefined;
}

export function EventSummaryCard({ event }: { event: Summary }) {
  return (
    <EventCard
      href={`/e/${event.slug}`}
      title={event.title}
      startsAt={new Date(event.startsAt)}
      timeZone={event.timezone}
      place={event.placeName ?? event.cityName}
      spots={event.spots}
      priceCents={null}
      tags={event.tags
        .filter((tag) => tag.category !== 'activity')
        .slice(0, 3)
        .map((tag) => tag.label)}
      badge={badgeFor(event)}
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
    <ul className="grid gap-4 sm:grid-cols-2">
      {events.map((e) => (
        <li key={e.id} className="flex">
          <EventSummaryCard event={e} />
        </li>
      ))}
    </ul>
  );
}
