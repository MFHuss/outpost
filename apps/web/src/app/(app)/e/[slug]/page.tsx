import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowsClockwise,
  Clock,
  LockSimple,
  MapPin,
  UsersThree,
} from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { Paper, Polaroid, SectionHeading } from '@/components/board';
import { ChatLinkButton } from '@/components/chat-link';
import { Button } from '@/components/button';
import { chipStyles } from '@/components/chip-styles';
import { FormError } from '@/components/fields';
import { LinkButton } from '@/components/link-button';
import { EventLocationMap } from '@/components/map/event-location-map';
import { PersonChip } from '@/components/person-chip';
import { ReportButton } from '@/components/report-button';
import { ShareButtons } from '@/components/share-buttons';
import { SignInButton } from '@/components/sign-in-button';
import { SpotsBar, TearOffProvider } from '@/components/spots-bar';
import { serverApi, viewerKind } from '@/lib/api';
import { env } from '@/lib/env';
import { eventBannerKey, isCalledOff, isOverStatus } from '@/lib/event-status';
import { eventDay, eventTimes } from '@/lib/format';
import { goingRest } from '@/lib/going';
import { money } from '@/lib/money';
import { eventReturnPath } from '@/lib/session';
import { finishSetup } from '../actions';
import { getEvent, getInviteOptions, getPaidState, getPeopleAtEvent } from './data';
import { JoinPanel } from './join-panel';
import { PaidPanel } from './paid-panel';
import { AfterEvent, GoQuietly, InviteFriends } from './social';
import { RecapPreview } from '@/components/recaps/recap-preview';

/** The Photos section (ADR 0050), for people who were there and the hosts. */
async function RecapSection({
  eventId,
  slug,
  title,
}: {
  eventId: string;
  slug: string;
  title: string;
}) {
  const api = await serverApi();
  const { data } = await api.GET('/v1/events/{id}/recaps', { params: { path: { id: eventId } } });
  // The API decides on every read; a refusal here shows nothing rather than a guess.
  if (!data) return null;
  return <RecapPreview eventId={eventId} slug={slug} eventTitle={title} initial={data} />;
}

/** Set to a MapLibre style URL to show where a public event is on the Trailhead map. */
const mapStyleUrl = () => process.env.NEXT_PUBLIC_MAP_STYLE_URL || undefined;

/** The highlighter date note at the top of the flyer: weekday, day, month. */
function DateNote({ startsAt, timeZone }: { startsAt: string; timeZone: string }) {
  const part = (opts: Intl.DateTimeFormatOptions) => formatInZone(startsAt, timeZone, opts);
  return (
    <div
      aria-hidden
      className="flex w-20 shrink-0 flex-col items-center justify-center rounded-sm bg-note py-2.5 text-text shadow-card"
    >
      <span className="text-sm font-bold uppercase">{part({ weekday: 'short' })}</span>
      <span className="font-heading text-4xl leading-none font-bold">
        {part({ day: 'numeric' })}
      </span>
      <span className="text-sm">{part({ month: 'short' })}</span>
    </div>
  );
}

/** Splits a translated string around one interpolated value, so the value can be a link. */
function around(text: string, marker: string): [string, string] {
  const i = text.indexOf(marker);
  return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + marker.length)];
}

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ invite?: string }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ slug }, { invite }] = await Promise.all([params, searchParams]);
  const event = await getEvent(slug, invite);
  if (!event) return { title: t('brand.name') };
  const summary = `${eventDay(event.startsAtLocal, event.timezone)} · ${event.placeName ?? event.cityName}`;
  return {
    title: event.title,
    description: summary,
    // Private events stay out of search engines.
    robots: event.visibility === 'invite_link' ? { index: false } : undefined,
    openGraph: { title: event.title, description: summary, type: 'website' },
  };
}

/** Screens 4.1 and 11.2: the page a shared link opens, signed in or not. */
export default async function EventPage({ params, searchParams }: Props) {
  const [{ slug }, { invite }] = await Promise.all([params, searchParams]);
  const [event, viewer] = await Promise.all([getEvent(slug, invite), viewerKind()]);
  if (!event) notFound();
  const signedIn = viewer === 'member';

  const live = ['open', 'confirmed'].includes(event.status);
  const started = new Date(event.startsAt) <= new Date();
  // joinNeedsInvite: in to read their payment history only; joining again needs the link.
  const joinable = live && !started && !event.joinNeedsInvite;
  const hosting = event.viewer.role === 'host';
  const inviteQuery = invite ? `?invite=${encodeURIComponent(invite)}` : '';
  const pageUrl = new URL(
    `/e/${event.slug}${event.visibility === 'invite_link' && event.inviteLinkToken ? `?invite=${event.inviteLinkToken}` : inviteQuery}`,
    env().APP_URL,
  ).toString();
  const rest = goingRest(event.going);
  const status = event.viewer.participationStatus;
  const calledOff = isCalledOff(event.status);
  const going = status === 'going' && !calledOff;
  const ended = isOverStatus(event.status) || (live && new Date(event.endsAt) <= new Date());
  const canInvite = signedIn && joinable && (hosting || (going && event.guestsCanInvite));
  // The API decides: on a paid event only people whose payment was captured (OQ-21).
  const wasThere = signedIn && event.viewer.wasThere;
  const [inviteOptions, peopleAtEvent, paid] = await Promise.all([
    canInvite ? getInviteOptions(event.id) : Promise.resolve(null),
    wasThere ? getPeopleAtEvent(event.id) : Promise.resolve(null),
    // Paid events (M3): where the viewer's money and spot stand.
    signedIn && !hosting && event.price ? getPaidState(event.id) : Promise.resolve(null),
  ]);
  const marker = '\u0000';
  const styleUrl = mapStyleUrl();
  const [hostBefore, hostAfter] = around(t('event.hostedBy', { name: marker }), marker);

  const bannerKey = eventBannerKey(event.status, started);
  const banner = bannerKey ? t(bannerKey) : null;

  return (
    <article className="flex flex-col gap-8">
      {banner && (
        <p
          role="status"
          className="rounded-hand bg-surface-muted px-4 py-3 font-bold text-text shadow-card"
        >
          {banner}
          {event.status === 'cancelled_by_host' && event.cancelReason && (
            <span className="mt-1 block font-normal text-text-muted">{event.cancelReason}</span>
          )}
        </p>
      )}

      {event.coverUrl && (
        // The cover is a polaroid taped above the flyer: a photo, so it may tilt.
        <Polaroid src={event.coverUrl} pinKey={`/e/${event.slug}`} className="mx-2 mt-2" />
      )}

      <TearOffProvider>
        {/* The flyer. It holds the tear-off tabs and sits right above Count me in, so it
            stays straight and has no fastener (ADR 0028: panels with controls). */}
        <Paper
          as="section"
          aria-labelledby="event-title"
          className="flex flex-col gap-6 p-5 sm:p-7"
        >
          <header className="flex gap-4">
            <DateNote startsAt={event.startsAtLocal} timeZone={event.timezone} />
            <div className="flex min-w-0 flex-col gap-2">
              <p className="text-sm font-bold text-accent-pressed">
                {eventDay(event.startsAtLocal, event.timezone)}
              </p>
              <h1
                id="event-title"
                // A long word next to the date tile (a neighbourhood name, say) is hyphenated at
                // phone width rather than split anywhere.
                className="text-3xl leading-tight font-bold break-words hyphens-auto text-text sm:text-4xl"
              >
                {event.title}
              </h1>
              <p className="text-base text-text-muted">
                {hostBefore}
                <Link
                  href={`/u/${event.host.username}`}
                  className="font-bold text-text underline-offset-4 hover:underline"
                >
                  {event.host.displayName}
                </Link>
                {hostAfter}
              </p>
              {event.community && (
                <p className="text-sm">
                  <Link
                    href={`/c/${event.community.slug}`}
                    className="font-bold text-accent-pressed underline-offset-4 hover:underline"
                  >
                    {t('event.inCommunity', { name: event.community.name })}
                  </Link>
                </p>
              )}
            </div>
          </header>
          <dl className="grid gap-4 border-y-2 border-dashed border-border py-5 sm:grid-cols-2">
            {/* Each group holds only its dt and dds (one wrapping div is all a dl
                allows); the icon sits in the dt beside the visually hidden term. */}
            <div className="grid grid-cols-[auto_1fr] content-start gap-x-3">
              <dt className="row-span-3">
                <Clock aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-pressed" />
                <span className="sr-only">{t('event.when')}</span>
              </dt>
              <dd className="col-start-2 font-bold text-text">
                {eventTimes(event.startsAtLocal, event.endsAtLocal, event.timezone)}
              </dd>
              {event.repeat !== 'none' && (
                <dd className="col-start-2 mt-1 flex items-center gap-1 text-sm text-text-muted">
                  <ArrowsClockwise aria-hidden className="size-4" />
                  {event.repeat === 'weekly' ? t('event.recurring') : t('event.recurringBiweekly')}
                </dd>
              )}
            </div>
            <div className="grid grid-cols-[auto_1fr] content-start gap-x-3">
              <dt className="row-span-3">
                {event.place ? (
                  <MapPin aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0 text-pin" />
                ) : (
                  <LockSimple aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-pressed" />
                )}
                <span className="sr-only">{t('event.where')}</span>
              </dt>
              {event.place ? (
                <>
                  <dd className="col-start-2 font-bold text-text">
                    {event.placePrivate ? (event.placeName ?? event.place.name) : event.place.name}
                  </dd>
                  <dd className="col-start-2 text-sm text-text-muted">{event.place.address}</dd>
                  {/* Only a booking the API reports as confirmed (ADR 0049); nothing in any other state. */}
                  {event.venueConfirmed && (
                    <dd className="col-start-2 text-sm font-semibold text-text">
                      {t('venueBooking.eventConfirmed')}
                    </dd>
                  )}
                  <dd className="col-start-2 mt-1 text-sm">
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${
                        event.placePrivate
                          ? encodeURIComponent(event.place.address)
                          : `${event.place.lat},${event.place.lng}`
                      }`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tap-link font-semibold text-accent-pressed underline-offset-4 hover:underline"
                    >
                      {t('event.openMap')}
                    </a>
                  </dd>
                </>
              ) : (
                <>
                  <dd className="col-start-2 font-bold text-text">
                    {event.placePrivate ? event.placeName : event.cityName}
                  </dd>
                  <dd className="col-start-2 text-sm text-text-muted">
                    {t('event.locationHidden')}
                  </dd>
                </>
              )}
            </div>
          </dl>

          {event.place && !event.placePrivate && styleUrl && (
            <EventLocationMap styleUrl={styleUrl} lat={event.place.lat} lng={event.place.lng} />
          )}

          {/* The tear-off tabs along the bottom of the flyer. */}
          {!calledOff && (
            <SpotsBar {...event.spots} mode="free" waitlist={!!event.price} closed={!joinable} />
          )}
        </Paper>

        <section
          aria-label={t('event.spots', { count: event.spots.taken, max: event.spots.max })}
          className="flex flex-col gap-5"
        >
          {event.visibility === 'approval' && !hosting && (
            <p className="text-sm text-text-muted">{t('event.approvalNeeded')}</p>
          )}

          {hosting ? (
            <div className="flex flex-col gap-3">
              <p className="self-start rounded-sm bg-accent-surface px-2.5 py-0.5 text-lg font-bold text-accent-pressed">
                {t('event.youreHosting')}
              </p>
              <div className="flex flex-wrap gap-2">
                <LinkButton href={`/e/${event.slug}/manage`}>{t('event.manage')}</LinkButton>
                {(live || event.status === 'draft') && (
                  <LinkButton href={`/e/${event.slug}/edit`} tone="secondary">
                    {t('event.edit')}
                  </LinkButton>
                )}
              </div>
            </div>
          ) : !signedIn ? (
            joinable && (
              <>
                {event.price && (
                  <div className="flex flex-col gap-1">
                    <p className="font-heading text-2xl font-bold text-text">
                      {t('pay.allIn', {
                        amount: money(event.price.allInCents, event.price.currency),
                      })}
                    </p>
                    <p className="text-sm font-semibold text-text">
                      {event.status === 'confirmed'
                        ? t(event.spots.open === 0 ? 'pay.waitlistChargeLater' : 'pay.chargedNow', {
                            amount: money(event.price.allInCents, event.price.currency),
                          })
                        : t('pay.noChargeUnless')}
                    </p>
                  </div>
                )}
                {viewer === 'settingUp' ? (
                  // Signed up but stopped partway: joining would be refused, so finish first.
                  <form
                    action={finishSetup.bind(null, { slug: event.slug, invite })}
                    className="flex flex-col gap-2"
                  >
                    <p className="text-sm text-text-muted">{t('event.finishSetUpBody')}</p>
                    <Button type="submit" size="lg" block>
                      {t('event.finishSetUp')}
                    </Button>
                  </form>
                ) : (
                  <SignInButton next={eventReturnPath(event.slug, invite)} size="lg" block>
                    {t('event.signInToJoin')}
                  </SignInButton>
                )}
              </>
            )
          ) : event.price ? (
            paid === 'unavailable' ? (
              <FormError message={t('errors.generic')} />
            ) : paid === 'suspended' ? (
              <p className="text-sm text-text-muted">{t('suspended.body')}</p>
            ) : paid ? (
              <PaidPanel
                eventId={event.id}
                slug={event.slug}
                invite={invite}
                eventStatus={event.status}
                joinable={joinable}
                spots={event.spots}
                price={event.price}
                mine={paid.mine}
                cards={paid.cards}
                provider={paid.provider}
              />
            ) : (
              <p className="text-sm text-text-muted">{t('pay.paymentsOff')}</p>
            )
          ) : (
            (joinable || going) && (
              <JoinPanel
                eventId={event.id}
                slug={event.slug}
                invite={invite}
                mode={event.visibility === 'approval' ? 'approval' : 'open'}
                status={
                  event.viewer.participationStatus === 'going' ||
                  event.viewer.participationStatus === 'requested' ||
                  event.viewer.participationStatus === 'declined'
                    ? event.viewer.participationStatus
                    : 'none'
                }
                full={event.spots.open === 0}
                calendarHref={`/e/${event.slug}/calendar.ics${inviteQuery}`}
              />
            )
          )}
          {signedIn && going && !hosting && !ended && (
            <GoQuietly
              eventId={event.id}
              slug={event.slug}
              visibility={event.attendanceVisibility ?? 'friends'}
            />
          )}
          {inviteOptions && (
            <InviteFriends
              eventId={event.id}
              friends={inviteOptions.friends}
              crews={inviteOptions.crews}
            />
          )}
        </section>
      </TearOffProvider>

      {peopleAtEvent && <AfterEvent slug={event.slug} data={peopleAtEvent} />}

      {signedIn && event.photos.canSee && (
        <RecapSection eventId={event.id} slug={event.slug} title={event.title} />
      )}

      {/* ADR 0047: the API returns the link only to the hosts and, after the event, to people who attended. */}
      {event.chatLink && (
        <section className="flex flex-col gap-3">
          <ChatLinkButton link={event.chatLink} host={hosting} />
        </section>
      )}

      {event.description && (
        <section className="flex flex-col gap-3">
          <SectionHeading>{t('event.about')}</SectionHeading>
          <p className="text-base whitespace-pre-line text-text">{event.description}</p>
        </section>
      )}

      {event.tags.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t('event.tags')}>
          {event.tags.map((tag) => (
            <li key={tag.id}>
              <a href={`/explore?tag=${tag.slug}`} className={chipStyles(false)}>
                {tag.label}
              </a>
            </li>
          ))}
        </ul>
      )}

      {/* A cancelled or called-off event has nobody going: the list would count people whose
          money is on its way back. */}
      <section className={calledOff ? 'hidden' : 'flex flex-col gap-3'}>
        <SectionHeading icon={<UsersThree aria-hidden className="size-6" />}>
          {t('event.whosGoing')}
        </SectionHeading>
        {event.going.count === 0 ? (
          <p className="text-text-muted">{t('event.noOneYet')}</p>
        ) : (
          <>
            <p className="text-text-muted">{t('event.goingCount', { count: event.going.count })}</p>
            {event.going.named.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {event.going.named.map((p) => (
                  <li key={p.username}>
                    <Link
                      href={`/u/${p.username}`}
                      className="inline-flex rounded-pill outline-none focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-info"
                    >
                      <PersonChip
                        person={{ name: p.displayName, avatarUrl: p.avatarUrl ?? undefined }}
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {rest.count > 0 && event.going.named.length > 0 && (
              <p className="text-sm text-text-muted">
                {t(rest.kind === 'more' ? 'event.goingMore' : 'event.goingQuietly', {
                  count: rest.count,
                })}
              </p>
            )}
          </>
        )}
      </section>

      {live && (
        <section className="flex flex-col gap-3">
          <SectionHeading>{t('event.share')}</SectionHeading>
          <ShareButtons url={pageUrl} title={event.title} />
        </section>
      )}

      {signedIn && !hosting && event.status !== 'draft' && (
        <ReportButton targetType="event" targetId={event.id} label={t('event.report')} />
      )}
    </article>
  );
}
