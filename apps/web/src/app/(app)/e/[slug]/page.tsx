import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowsClockwise, Info, LockSimple, MapPin } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import {
  commitBarText,
  countLines,
  hasEnded,
  leavingLine,
  noPhotoText,
  priceText,
  promisesNoCharge,
  timelineSteps,
} from '@outpost/validation';
import { Note, SectionHeading } from '@/components/surfaces';
import { ChatLinkButton } from '@/components/chat-link';
import { Button } from '@/components/button';
import { tagStyles } from '@/components/chip-styles';
import { FormError } from '@/components/fields';
import { LinkButton } from '@/components/link-button';
import { EventLocationMap } from '@/components/map/event-location-map';
import { Avatar, PersonChip, ProfileLink } from '@/components/person-chip';
import { ReportButton } from '@/components/report-button';
import { ShareButtons } from '@/components/share-buttons';
import { SignInButton } from '@/components/sign-in-button';
import { serverApi, viewerKind } from '@/lib/api';
import { env } from '@/lib/env';
import { eventBannerKey, isCalledOff } from '@/lib/event-status';
import { eventDay, eventTimes } from '@/lib/format';
import { goingRest } from '@/lib/going';
import { money } from '@/lib/money';
import { eventReturnPath } from '@/lib/session';
import { finishSetup } from '../actions';
import { Arrival } from './arrival';
import { CommitBar } from './commit-bar';
import { FocusOnArrival } from './focus-on-arrival';
import { getEvent, getInviteOptions, getPaidState, getPeopleAtEvent } from './data';
import { JoinPanel } from './join-panel';
import { PaidPanel } from './paid-panel';
import { AfterEvent, GoQuietly, InviteFriends } from './social';
import { SummaryBox } from './summary-box';
import { Timeline } from './timeline';
import type { EventDetail } from './view';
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

/** The photo, edge to edge on a phone. With none, the start time large (never a stock picture). */
function Cover({ event, first }: { event: EventDetail; first: boolean }) {
  // Out of the page's side padding, and its top padding when nothing is above it.
  const bleed = `max-md:-mx-4 ${first ? 'max-md:-mt-6' : ''} md:rounded-lg`;
  if (event.coverUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- our CDN, already resized; never through the image optimizer
      <img
        decoding="async"
        src={event.coverUrl}
        alt=""
        referrerPolicy="no-referrer"
        className={`${bleed} h-[270px] w-full max-w-none bg-surface-muted object-cover max-md:w-[calc(100%+2rem)] md:aspect-[17/10] md:h-auto`}
      />
    );
  }
  const { time, line } = noPhotoText(event);
  return (
    // The lines under it say the same, so it is hidden from screen readers.
    <div
      aria-hidden
      className={`${bleed} flex min-h-[150px] flex-col justify-end gap-1 bg-signal-surface p-4 text-text md:min-h-[220px] md:p-6 forced-colors:border`}
    >
      <span className="text-3xl leading-none font-bold">{time}</span>
      <span className="text-base wrap-anywhere">{line}</span>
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
  searchParams: Promise<{ invite?: string; join?: string }>;
};

/**
 * Lets the join bar reach the foot of an iPhone's screen with its padding clear of the home
 * indicator: without `cover` the safe-area insets are all zero. The body keeps the page out of the
 * notch when the phone is on its side (globals.css).
 */
export const viewport: Viewport = { viewportFit: 'cover' };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ slug }, { invite }] = await Promise.all([params, searchParams]);
  const event = await getEvent(slug, invite);
  if (!event) return { title: t('brand.name') };
  const summary = `${eventDay(event.startsAtLocal, event.timezone)} · ${event.placeName ?? event.cityName}`;
  return {
    // The link picture's address has to be the public one, whatever host served this page.
    metadataBase: new URL(env().APP_URL),
    title: event.title,
    description: summary,
    // Private events stay out of search engines.
    robots: event.visibility === 'invite_link' ? { index: false } : undefined,
    openGraph: { title: event.title, description: summary, type: 'website' },
  };
}

/** Screens 4.1 and 11.2: the page a shared link opens, signed in or not. */
export default async function EventPage({ params, searchParams }: Props) {
  const [{ slug }, { invite, join }] = await Promise.all([params, searchParams]);
  const [event, viewer] = await Promise.all([getEvent(slug, invite), viewerKind()]);
  if (!event) notFound();
  const signedIn = viewer === 'member';

  const now = new Date();
  const live = ['open', 'confirmed'].includes(event.status);
  const started = new Date(event.startsAt) <= now;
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
  const ended = hasEnded(event, now);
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

  const mine = paid && typeof paid === 'object' ? paid.mine : null;
  const who = { kind: viewer, mine };
  const bar = commitBarText(event, who, now, !!mine);
  const leaving = leavingLine(event, mine, now);
  const { spots } = event;
  // "I'm in too" on Home ended here without a spot (joinFromHome). The page says why when it can;
  // this is for the rest, and only while it is still true.
  const notIn = join === 'no' && !!bar;
  const filled = join === 'no' && !event.price && joinable && spots.open <= 0 && !status;
  const placeName =
    event.place && !event.placePrivate ? event.place.name : (event.placeName ?? event.place?.name);

  return (
    <article
      data-page="wide"
      className="@container mx-auto flex w-full max-w-[73rem] flex-col gap-6"
    >
      {banner && (
        <p role="status" className="rounded-lg bg-surface-muted px-4 py-3 font-bold text-text">
          {banner}
          {event.status === 'cancelled_by_host' && event.cancelReason && (
            <span className="mt-1 block font-normal text-text-muted">{event.cancelReason}</span>
          )}
        </p>
      )}

      {/* One column, in this order. Wide, the join card moves to a second column beside both
          parts. It is one element either way: a copy would announce things twice. */}
      <div className="grid grid-cols-1 gap-y-6 @min-[58rem]:grid-cols-[minmax(0,1fr)_24rem] @min-[58rem]:grid-rows-[auto_1fr] @min-[58rem]:gap-x-14 @min-[58rem]:gap-y-10">
        <div className="flex min-w-0 flex-col gap-5 @min-[58rem]:gap-7">
          <Cover event={event} first={!banner} />
          <header className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <p
                className={`text-sm font-bold text-balance ${live && !ended ? 'text-signal' : 'text-text-muted'}`}
              >
                {t('planCard.dateTime', {
                  date: eventDay(event.startsAtLocal, event.timezone),
                  time: eventTimes(event.startsAtLocal, event.endsAtLocal, event.timezone),
                })}
              </p>
              {event.repeat !== 'none' && (
                <p className="flex items-center gap-1.5 text-sm text-text-muted">
                  <ArrowsClockwise aria-hidden className="size-4" />
                  {event.repeat === 'weekly' ? t('event.recurring') : t('event.recurringBiweekly')}
                </p>
              )}
              <h1
                dir="auto"
                // A long word (a neighbourhood name, say) is hyphenated at phone width rather
                // than split anywhere.
                className="text-2xl font-bold break-words hyphens-auto text-text md:text-3xl"
              >
                {event.title}
              </h1>
            </div>
            <div
              className={`grid items-start gap-4 ${
                event.hostNote
                  ? '@min-[40rem]:grid-cols-[minmax(0,1fr)_15rem] @min-[40rem]:gap-x-10'
                  : ''
              }`}
            >
              <div className="flex min-w-0 flex-col gap-1">
                <p className="flex items-center gap-3 text-base text-text">
                  <Avatar person={toPerson(event.host)} />
                  <span className="min-w-0 wrap-anywhere">
                    {hostBefore}
                    <ProfileLink
                      username={event.host.username}
                      className="font-bold underline-offset-4 [a]:hover:underline"
                    >
                      {event.host.displayName}
                    </ProfileLink>
                    {hostAfter}
                  </span>
                </p>
                {event.community && (
                  <p className="text-sm">
                    <Link
                      href={`/c/${event.community.slug}`}
                      className="inline-flex min-h-11 items-center font-bold text-accent-pressed underline-offset-4 hover:underline"
                    >
                      {t('event.inCommunity', { name: event.community.name })}
                    </Link>
                  </p>
                )}
              </div>
              {event.hostNote && (
                <div className="ms-8 @min-[40rem]:col-start-2 @min-[40rem]:row-span-2 @min-[40rem]:row-start-1 @min-[40rem]:ms-0">
                  <Note by={event.host.displayName}>{event.hostNote}</Note>
                </div>
              )}
              {event.tags.length > 0 && (
                <ul className="flex flex-wrap gap-x-2" aria-label={t('event.tags')}>
                  {event.tags.map((tag) => (
                    <li key={tag.id}>
                      {/* The link is 44px high; the pill in it is 28px, as on a card. */}
                      <Link
                        href={`/explore?tag=${tag.slug}`}
                        className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
                      >
                        <span className={tagStyles}>{tag.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </header>
        </div>

        {/* The join card. In a tall enough window it stays in view, and scrolls inside itself if
            it grows past the window (an open card form, a long list of friends). */}
        <div
          data-join-card
          className="flex min-w-0 flex-col gap-6 has-[>#join:only-child:empty]:hidden @min-[58rem]:col-start-2 @min-[58rem]:row-span-2 @min-[58rem]:row-start-1 @min-[58rem]:self-start @min-[58rem]:rounded-[20px] @min-[58rem]:border @min-[58rem]:border-border @min-[58rem]:bg-surface @min-[58rem]:p-6 @min-[58rem]:shadow-raised @min-[58rem]:[@media(min-height:44rem)]:sticky @min-[58rem]:[@media(min-height:44rem)]:top-[5.25rem] @min-[58rem]:[@media(min-height:44rem)]:max-h-[calc(100dvh-6.25rem)] @min-[58rem]:[@media(min-height:44rem)]:overflow-y-auto"
        >
          {!calledOff && (
            <SummaryBox
              price={priceText(event, mine, now)}
              count={t('event.spots', { count: spots.taken, max: spots.max })}
              lines={countLines(event, mine, now)}
              promise={promisesNoCharge(event, mine, now)}
            />
          )}

          <section
            id="join"
            tabIndex={-1}
            aria-label={t('event.spots', { count: event.spots.taken, max: event.spots.max })}
            className="flex min-w-0 flex-col gap-5"
          >
            {(notIn || filled) && (
              <FocusOnArrival
                as="p"
                scroll
                forget="join"
                className="rounded-md bg-surface-muted px-4 py-3 text-base font-semibold text-text"
              >
                {t(filled ? 'errors.api.event_full' : 'joined.notYet')}
              </FocusOnArrival>
            )}
            {event.visibility === 'approval' && !hosting && !calledOff && !ended && (
              <p className="text-sm text-text-muted">{t('event.approvalNeeded')}</p>
            )}

            {hosting ? (
              <div className="flex flex-col gap-3">
                <p className="self-start rounded-pill bg-accent-surface px-3.5 py-1 text-base font-bold text-accent-pressed">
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
                  {/* Before go/no-go the box above says nobody is charged unless it happens. */}
                  {event.price && event.status === 'confirmed' && (
                    <p className="text-sm font-semibold text-text">
                      {t(event.spots.open === 0 ? 'pay.waitlistChargeLater' : 'pay.chargedNow', {
                        amount: money(event.price.allInCents, event.price.currency),
                      })}
                    </p>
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
                    <div className="flex flex-col gap-2">
                      <SignInButton next={eventReturnPath(event.slug, invite)} size="lg" block>
                        {t('event.signInToJoin')}
                      </SignInButton>
                      <p className="text-sm text-text-muted">{t('eventPage.noAccount')}</p>
                    </div>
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
        </div>

        <div className="flex min-w-0 flex-col gap-10 @max-[58rem]:mt-4 @min-[58rem]:max-w-[43rem]">
          <Timeline steps={timelineSteps(event, who, now)} />

          <Arrival
            note={event.arrivalNote}
            hostName={event.host.displayName}
            upcoming={live && !started}
          />

          {/* A cancelled or called-off event has nobody going: the list would count people whose
              money is on its way back. */}
          {!calledOff && (
            <section className="flex flex-col gap-3">
              <SectionHeading>{t('eventPage.whosIn')}</SectionHeading>
              {event.going.count === 0 ? (
                <p className="text-text-muted">{t('event.noOneYet')}</p>
              ) : (
                <>
                  {event.going.named.length > 0 ? (
                    <ul className="flex flex-wrap gap-x-2">
                      {event.going.named.map((p) => (
                        <li key={p.username} className="max-w-full min-w-0">
                          <Link
                            href={`/u/${p.username}`}
                            className="inline-flex min-h-11 max-w-full items-center rounded-pill outline-none *:min-w-0 focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-info"
                          >
                            <PersonChip person={toPerson(p)} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-text">
                      {t('event.goingCount', { count: event.going.count })}
                    </p>
                  )}
                  {rest.count > 0 && event.going.named.length > 0 && (
                    <p className="text-text">
                      {t(rest.kind === 'more' ? 'event.goingMore' : 'event.goingQuietly', {
                        count: rest.count,
                      })}
                    </p>
                  )}
                </>
              )}
              {live && !started && (
                <p className="text-sm text-text-muted">
                  {event.price
                    ? t('eventPage.makesIt', { min: spots.min, max: spots.max })
                    : t('eventPage.roomFor', { max: spots.max })}
                </p>
              )}
            </section>
          )}

          <section className="flex flex-col gap-3">
            <SectionHeading>{t('event.where')}</SectionHeading>
            <div className="flex items-start gap-3">
              {event.place ? (
                <MapPin aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0 text-brand" />
              ) : (
                <LockSimple aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-pressed" />
              )}
              <div className="flex min-w-0 flex-col items-start gap-1 wrap-anywhere">
                {event.place ? (
                  <>
                    <p className="font-bold text-text">{placeName}</p>
                    <p className="text-sm text-text-muted">{event.place.address}</p>
                    {/* Only a booking the API reports as confirmed (ADR 0049); nothing in any other state. */}
                    {event.venueConfirmed && (
                      <p className="text-sm font-semibold text-text">
                        {t('venueBooking.eventConfirmed')}
                      </p>
                    )}
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${
                        event.placePrivate
                          ? encodeURIComponent(event.place.address)
                          : `${event.place.lat},${event.place.lng}`
                      }`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-accent-pressed underline underline-offset-4"
                    >
                      {t('event.openMap')}
                    </a>
                  </>
                ) : (
                  <>
                    <p className="font-bold text-text">
                      {event.placePrivate ? event.placeName : event.cityName}
                    </p>
                    <p className="text-sm text-text-muted">{t('event.locationHidden')}</p>
                  </>
                )}
              </div>
            </div>
            {event.place && !event.placePrivate && styleUrl && (
              <EventLocationMap styleUrl={styleUrl} lat={event.place.lat} lng={event.place.lng} />
            )}
          </section>

          {(event.description || leaving) && (
            <section className="flex flex-col gap-3">
              {event.description && (
                <>
                  <SectionHeading>{t('event.about')}</SectionHeading>
                  <p dir="auto" className="text-base whitespace-pre-line text-text wrap-anywhere">
                    {event.description}
                  </p>
                </>
              )}
              {leaving && <p className="text-sm text-text-muted">{leaving}</p>}
            </section>
          )}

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

          {live && (
            <section className="flex flex-col gap-3">
              <SectionHeading>{t('event.share')}</SectionHeading>
              <ShareButtons url={pageUrl} title={event.title} />
            </section>
          )}

          {signedIn && !hosting && event.status !== 'draft' && (
            <ReportButton targetType="event" targetId={event.id} label={t('event.report')} />
          )}

          {viewer === 'visitor' && (
            <section className="flex items-start gap-4 border-t border-border pt-6">
              <span
                aria-hidden
                className="flex size-10 shrink-0 items-center justify-center rounded-pill bg-accent-surface text-accent-pressed"
              >
                <Info className="size-5" />
              </span>
              <div className="flex flex-col items-start text-sm text-text">
                <h2 className="text-base font-bold">{t('eventPage.newHere')}</h2>
                <p>{t('eventPage.newHereBody')}</p>
                <Link
                  href="/help#go-no-go"
                  className="inline-flex min-h-11 items-center font-bold text-accent-pressed underline underline-offset-4"
                >
                  {t('eventPage.howItWorks')}
                </Link>
              </div>
            </section>
          )}
        </div>
      </div>

      {bar && <CommitBar {...bar} />}
    </article>
  );
}

const toPerson = (p: { displayName: string; avatarUrl?: string | null }) => ({
  name: p.displayName,
  avatarUrl: p.avatarUrl ?? undefined,
});
