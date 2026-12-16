import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { wallTimeIn } from '@outpost/validation';
import { LinkButton } from '@/components/link-button';
import { PersonChip } from '@/components/person-chip';
import { ShareButtons } from '@/components/share-buttons';
import { SpotsBar } from '@/components/spots-bar';
import { serverApi } from '@/lib/api';
import { foundOrThrow } from '@/lib/found-or-throw';
import { env } from '@/lib/env';
import { isLiveNow, isOverStatus } from '@/lib/event-status';
import { eventDay, eventTimes, shortDateTime } from '@/lib/format';
import { getEvent } from '../data';
import {
  CancelEvent,
  ChatLinkForm,
  InviteLink,
  PublishButton,
  RequestActions,
  SeriesEdit,
  SeriesToggle,
} from './controls';
import { VenueBookingSection } from './venue-booking';
import { PhotosSwitch } from './photos-switch';
import { PageTitle, SectionHeading } from '@/components/board';

const pad = (n: number) => String(n).padStart(2, '0');

export const metadata = { title: t('manage.title') };

/** Screens 5.7 (just published), 5.8 (manage) and 5.9 (requests). */
export default async function ManagePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ published?: string; saved?: string }>;
}) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const summary = await getEvent(slug);
  if (!summary) notFound();
  if (summary.viewer.role !== 'host') redirect(`/e/${slug}`);

  const api = await serverApi();
  const paidLive = !!summary.price && isLiveNow(summary);
  const [manage, series, tags] = await Promise.all([
    api.GET('/v1/events/{id}/manage', { params: { path: { id: summary.id } } }),
    summary.seriesId
      ? api.GET('/v1/series/{id}', { params: { path: { id: summary.seriesId } } })
      : Promise.resolve(null),
    summary.seriesId ? api.GET('/v1/tags') : Promise.resolve(null),
  ]);
  // Same rule as the event page: only a 4xx says "not found"; a failure on our side throws.
  const data = foundOrThrow(manage, 'the manage page');
  if (!data) notFound();
  const { event, requests, attendees } = data;
  // Decided from the end time too: a past event can still say `confirmed`.
  const live = isLiveNow(event);
  // Once it's over the list is who went: on a paid event, the people who paid (OQ-21).
  const ended =
    isOverStatus(event.status) ||
    (['open', 'confirmed'].includes(event.status) && new Date(event.endsAt) <= new Date());
  const isDraft = event.status === 'draft';
  const base = env().APP_URL;
  const publicUrl = new URL(`/e/${slug}`, base).toString();
  const inviteUrl = event.inviteLinkToken
    ? new URL(`/e/${slug}?invite=${event.inviteLinkToken}`, base).toString()
    : publicUrl;
  const shareUrl = event.visibility === 'invite_link' ? inviteUrl : publicUrl;
  const notice =
    sp.published === '1'
      ? t('create.published')
      : sp.saved === 'draft'
        ? t('create.draftSaved')
        : sp.saved === 'changes'
          ? t('create.changesSaved')
          : null;
  const ids = { eventId: event.id, slug };
  const wall = wallTimeIn(new Date(event.startsAt), event.timezone);
  const startTime = `${pad(wall.hour)}:${pad(wall.minute)}`;

  return (
    <div className="flex flex-col gap-8">
      {notice && (
        <p
          role="status"
          className="rounded-md bg-success-surface px-4 py-3 font-semibold text-success"
        >
          {notice}
        </p>
      )}

      <header className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-text-muted">{t('manage.title')}</p>
        <PageTitle>
          <Link href={`/e/${slug}`} className="hover:underline">
            {event.title}
          </Link>
        </PageTitle>
        <p className="text-text-muted">
          {eventDay(event.startsAtLocal, event.timezone)},{' '}
          {eventTimes(event.startsAtLocal, event.endsAtLocal, event.timezone)}
        </p>
        {(live || isDraft) && (
          <LinkButton href={`/e/${slug}/edit`} tone="secondary" className="mt-2 self-start">
            {t('event.edit')}
          </LinkButton>
        )}
      </header>

      {isDraft && <PublishButton {...ids} />}

      {live && (
        <section className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card">
          <SpotsBar {...event.spots} mode="free" waitlist={!!event.price} />
          <ShareButtons url={shareUrl} title={event.title} />
        </section>
      )}

      <VenueBookingSection
        {...ids}
        venueBooking={data.venueBooking}
        venueName={event.place && !event.placePrivate ? event.place.name : null}
        timeZone={event.timezone}
        paidOpen={!!event.price && event.status === 'open'}
        primaryHost={summary.viewer.primaryHost}
      />

      {event.status !== 'cancelled_by_host' && event.status !== 'not_happening' && (
        <section className="flex flex-col gap-2">
          <SectionHeading>{t('chatLink.hostTitle')}</SectionHeading>
          <ChatLinkForm {...ids} current={event.chatLink} />
        </section>
      )}

      {event.photos.available && typeof event.photos.allowed === 'boolean' && (
        <section className="flex flex-col gap-2">
          <SectionHeading>{t('recap.title')}</SectionHeading>
          <PhotosSwitch
            eventId={event.id}
            slug={event.slug}
            allowed={event.photos.allowed}
            sensitive={event.tags.some((tag) => tag.isSensitive)}
          />
        </section>
      )}

      {event.visibility === 'approval' && (
        <section className="flex flex-col gap-3">
          <SectionHeading>
            {t('manage.requests')} ({requests.length})
          </SectionHeading>
          {requests.length === 0 ? (
            <p className="text-text-muted">{t('manage.noRequests')}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {requests.map((r) => (
                <li
                  key={r.participationId}
                  className="flex flex-col gap-3 rounded-hand bg-surface p-4 shadow-card"
                >
                  <Link
                    href={`/u/${r.person.username}`}
                    className="inline-flex self-start rounded-pill"
                  >
                    <PersonChip
                      person={{
                        name: r.person.displayName,
                        avatarUrl: r.person.avatarUrl ?? undefined,
                      }}
                      detail={`@${r.person.username}`}
                    />
                  </Link>
                  {r.note && <p className="text-text">&ldquo;{r.note}&rdquo;</p>}
                  <RequestActions {...ids} participationId={r.participationId} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="flex flex-col gap-3">
        <SectionHeading>
          {t(ended ? 'manage.went' : 'manage.going')} ({attendees.length})
        </SectionHeading>
        {attendees.length === 0 ? (
          <p className="text-text-muted">{t(ended ? 'manage.nobodyWent' : 'manage.noOneYet')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {attendees.map((a) => (
              <li
                key={a.participationId}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <Link href={`/u/${a.person.username}`} className="inline-flex rounded-pill">
                  <PersonChip
                    person={{
                      name: a.person.displayName,
                      avatarUrl: a.person.avatarUrl ?? undefined,
                    }}
                    detail={`@${a.person.username}`}
                  />
                </Link>
                <span className="text-sm text-text-muted">
                  {t('manage.joined', { when: shortDateTime(a.joinedAt, event.timezone) })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {event.visibility === 'invite_link' && live && (
        <section className="flex flex-col gap-2">
          <SectionHeading>{t('manage.inviteLink')}</SectionHeading>
          <p className="text-sm text-text-muted">{t('manage.inviteLinkHelp')}</p>
          <InviteLink {...ids} url={inviteUrl} />
        </section>
      )}

      {series?.data && (
        <section className="flex flex-col gap-2">
          <SectionHeading>{t('manage.series')}</SectionHeading>
          <p className="text-sm text-text-muted">
            {series.data.paused ? t('manage.seriesPaused') : t('manage.seriesActive')}
          </p>
          <SeriesToggle seriesId={series.data.id} slug={slug} paused={series.data.paused} />
          {series.data.upcoming.length > 0 && (
            <SeriesEdit
              seriesId={series.data.id}
              slug={slug}
              initial={{
                title: event.title,
                description: event.description,
                venueId: event.venueId,
                startTime,
                durationMinutes: Math.round(
                  (Date.parse(event.endsAt) - Date.parse(event.startsAt)) / 60_000,
                ),
                minSpots: event.spots.min,
                maxSpots: event.spots.max,
                tagIds: event.tags.map((tag) => tag.id),
              }}
              venue={
                event.venueId && event.place
                  ? { id: event.venueId, name: event.place.name, address: event.place.address }
                  : null
              }
              tags={tags?.data ?? []}
            />
          )}
        </section>
      )}

      {(live || isDraft) && (
        <CancelEvent
          {...ids}
          title={event.title}
          going={attendees.length}
          isDraft={isDraft}
          // Screen 5.11: the event's own host reads the refunds when the sheet opens. Co-hosts
          // are refused them by the API (an open question), so their sheet has no money line.
          paidImpact={paidLive && summary.viewer.primaryHost}
          eventStatus={event.status}
        />
      )}
    </div>
  );
}
