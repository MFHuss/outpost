import { notFound, redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { wallTimeIn } from '@outpost/validation';
import { serverApi } from '@/lib/api';
import { paymentsSetup } from '@/lib/payments';
import { isActiveBooking } from '@/lib/venue-booking';
import { updateEvent } from '../../../create/actions';
import { EventForm } from '../../../create/event-form';
import { hostWeek } from '../../../create/plan-form';
import { getEvent } from '../data';
import { PageTitle } from '@/components/board';

export const metadata = { title: t('create.editTitle') };

const pad = (n: number) => String(n).padStart(2, '0');

/** Screen 5.10. People who joined are told about time and place changes. */
export default async function EditEventPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ slug }, { error }] = await Promise.all([params, searchParams]);
  const event = await getEvent(slug);
  if (!event) notFound();
  if (event.viewer.role !== 'host') redirect(`/e/${slug}`);
  if (!['draft', 'open', 'confirmed'].includes(event.status)) redirect(`/e/${slug}/manage`);

  const api = await serverApi();
  const [{ data: tags }, { data: hosting }, payments, venueAsked, { data: home }] =
    await Promise.all([
      api.GET('/v1/tags'),
      api.GET('/v1/communities/hosting'),
      // Price, refund policy and decision time are fixed once it's published.
      paymentsSetup(api, event.status !== 'draft'),
      // ADR 0049: only an active venue request gets the warning about what edits do to it.
      event.status === 'draft'
        ? Promise.resolve(false)
        : api
            .GET('/v1/events/{id}/manage', { params: { path: { id: event.id } } })
            .then((r) => isActiveBooking(r.data?.venueBooking?.latest)),
      api.GET('/v1/home'),
    ]);
  const communities = (hosting ?? []).map((c) => ({ id: c.id, name: c.name }));
  // Keep the current community selectable even if the viewer no longer hosts it.
  if (
    event.communityId &&
    event.community &&
    !communities.some((c) => c.id === event.communityId)
  ) {
    communities.push({ id: event.communityId, name: event.community.name });
  }
  const w = wallTimeIn(new Date(event.startsAt), event.timezone);
  const minutes = Math.round((Date.parse(event.endsAt) - Date.parse(event.startsAt)) / 60_000);

  const privateArea =
    event.placePrivate && event.privateAreaName && event.location
      ? {
          id: 'area',
          name: event.privateAreaName,
          address: event.placeName ?? '',
          lat: event.location.lat,
          lng: event.location.lng,
        }
      : null;

  return (
    <div className="flex flex-col gap-8">
      <PageTitle>{t('create.editTitle')}</PageTitle>
      {venueAsked && (
        <p className="rounded-md bg-surface-muted px-4 py-3 text-text">
          {t('venueBooking.editWarning')}
        </p>
      )}
      <EventForm
        mode="edit"
        tags={tags ?? []}
        communities={communities}
        payments={event.status === 'draft' || event.price ? payments : undefined}
        action={updateEvent.bind(null, {
          eventId: event.id,
          slug,
          coverMediaId: event.coverMediaId,
          communityId: event.communityId,
          startsAt: event.startsAt,
          privateKey: privateArea
            ? [event.place?.address, privateArea.name, privateArea.lat, privateArea.lng].join('|')
            : null,
        })}
        initialError={error}
        week={hostWeek(home, new Date(), event.id)}
        hostName={event.host.displayName}
        initial={{
          title: event.title,
          description: event.description,
          hostNote: event.hostNote ?? '',
          arrivalNote: event.arrivalNote ?? '',
          dayPlan: (event.dayPlan ?? []).join('\n'),
          tagIds: event.tags.map((tag) => tag.id),
          date: `${w.year}-${pad(w.month)}-${pad(w.day)}`,
          time: `${pad(w.hour)}:${pad(w.minute)}`,
          durationMinutes: minutes,
          repeat: event.repeat,
          privateMode: event.placePrivate,
          privateAddress: event.placePrivate ? (event.place?.address ?? '') : '',
          area: privateArea,
          venue:
            event.venueId && event.place
              ? { id: event.venueId, name: event.place.name, address: event.place.address }
              : null,
          minSpots: event.spots.min,
          maxSpots: event.spots.max,
          visibility: event.visibility,
          locationReveal: event.locationReveal,
          cover: event.coverMediaId
            ? {
                mediaId: event.coverMediaId,
                url: event.coverUrl,
                status: event.coverUrl ? 'approved' : 'pending',
              }
            : null,
          communityId: event.communityId ?? '',
          guestsCanInvite: event.guestsCanInvite,
          price: event.price ? (event.price.priceCents / 100).toFixed(2) : '',
          refundPolicy: event.price?.refundPolicy ?? 'full_until_48h',
          goNoGoHoursBefore: event.price?.goNoGoAt
            ? Math.round(
                (Date.parse(event.startsAt) - Date.parse(event.price.goNoGoAt)) / 3_600_000,
              )
            : 48,
        }}
      />
    </div>
  );
}
