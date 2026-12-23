import { useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { ArrowsClockwise, House, Info, LockSimple, MapPin } from 'phosphor-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  Linking,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type Text as RNText,
} from 'react-native';
import { t } from '@outpost/i18n';
import {
  commitBarText,
  countLines,
  hasEnded,
  leavingLine,
  priceText,
  promisesNoCharge,
  timelineSteps,
} from '@outpost/validation';
import { AfterEvent } from '@/components/after-event';
import { Avatar, PersonChip } from '@/components/avatar';
import { Button } from '@/components/button';
import { SectionTitle } from '@/components/card';
import { ChatLinkButton } from '@/components/chat-link';
import { Tag } from '@/components/chip';
import {
  Arrival,
  CommitBar,
  EventCover,
  JoinRefused,
  SummaryBox,
  Timeline,
} from '@/components/event-page';
import { GoQuietly } from '@/components/go-quietly';
import { InvitePanel } from '@/components/invite-panel';
import { JoinPanel } from '@/components/join-panel';
import { Note } from '@/components/note';
import { Notice } from '@/components/notice';
import { ChargeNow, PaidPanel } from '@/components/paid-panel';
import { RecapCard } from '@/components/recap-card';
import { ReportButton } from '@/components/report-button';
import { Screen, type ScreenHandle } from '@/components/screen';
import { ShareButtons } from '@/components/share-buttons';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { focusOn } from '@/lib/announce';
import { ApiRequestError } from '@/lib/api';
import { config } from '@/lib/config';
import { barSticks, joinOnScreen, refusedJoinKey, stillRefused } from '@/lib/event-page';
import { eventShareUrl, eventState, socialState } from '@/lib/event-state';
import { eventDay, eventTimes } from '@/lib/format';
import { refreshPaidEvent, usePaidStanding } from '@/lib/payments';
import { useEvent } from '@/lib/queries';
import { useSessionStatus } from '@/lib/session';
import { colors, radius, space, tapTarget } from '@/lib/theme';

/**
 * Screen 4.1, the key screen. Opens from Explore, Plans, the inbox, a push, or
 * a shared link (outpost://e/<slug>, or https://<domain>/e/<slug> once
 * universal links are set up). Readable signed out, like the web page.
 */
export default function EventPage() {
  const router = useRouter();
  const {
    slug,
    invite,
    join: answer,
  } = useLocalSearchParams<{ slug: string; invite?: string; join?: string }>();
  const signedIn = useSessionStatus() === 'signedIn';
  const query = useEvent(slug, invite);
  const qc = useQueryClient();
  const { mine } = usePaidStanding(query.data);

  // "I'm in too" on Home was refused. Answered once: the address forgets it, as on the web.
  const navigation = useNavigation<{ setParams: (params: { join?: string }) => void }>();
  const [told, setTold] = useState(false);
  const tell = stillRefused(told, answer, query.data?.viewer.participationStatus);
  if (tell !== told) setTold(tell);
  useEffect(() => {
    if (answer) navigation.setParams({ join: undefined });
  }, [answer, navigation]);

  // The bar at the foot steps aside while the join section is on screen.
  const page = useRef<ScreenHandle>(null);
  const join = useRef<View>(null);
  const start = useRef<View | RNText>(null);
  const seen = useRef({
    window: { top: 0, bottom: 0 },
    join: null as { y: number; height: number } | null,
  });
  const [joinShown, setJoinShown] = useState(false);
  const look = (next: Partial<typeof seen.current>) => {
    seen.current = { ...seen.current, ...next };
    setJoinShown(joinOnScreen(seen.current.window, seen.current.join));
  };
  const sticks = barSticks(useWindowDimensions());

  const header = (
    <Stack.Screen
      options={{
        headerLeft: router.canGoBack()
          ? undefined
          : () => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('nav.home')}
                onPress={() => router.replace('/')}
                style={styles.headerButton}
              >
                <House size={24} color={colors.text} />
              </Pressable>
            ),
      }}
    />
  );

  if (query.isPending) {
    return (
      <Screen edges={['bottom']}>
        {header}
        <CardSkeletons count={1} />
      </Screen>
    );
  }
  const missing = query.error instanceof ApiRequestError && query.error.status === 404;
  // A failed background refetch keeps the loaded event, unless it is gone.
  if (query.isLoadingError || (query.isError && missing)) {
    return (
      <Screen edges={['bottom']}>
        {header}
        {missing ? (
          <EmptyCard message={t('event.notFound')} />
        ) : (
          <ErrorState onRetry={() => void query.refetch()} />
        )}
      </Screen>
    );
  }

  const event = query.data;
  const now = new Date();
  const s = eventState(event, signedIn, now);
  const social = socialState(event, signedIn, now);
  const shareUrl = eventShareUrl(config.webUrl, event, invite);
  const { spots, price, place, going } = event;
  const upcoming = s.live && !s.started;
  const steps = timelineSteps(event, { kind: signedIn ? 'member' : 'visitor', mine }, now);
  const leaving = leavingLine(event, mine, now);
  const bar = commitBarText(event, { kind: signedIn ? 'member' : 'visitor', mine }, now, !!mine);
  // "I'm in too" on Home ended here without a spot.
  const refused = told ? refusedJoinKey(event, { joinable: s.joinable, bar: !!bar }) : null;
  const commitBar = bar && (
    <CommitBar
      {...bar}
      onPress={() => {
        if (join.current) page.current?.jumpTo(join.current);
        focusOn(start.current);
      }}
    />
  );
  const startRef = (node: View | RNText | null) => {
    start.current = node;
  };
  const openProfile = (username: string) =>
    router.push({ pathname: '/u/[username]', params: { username } });
  const hostLine = (
    <View style={styles.host}>
      <Avatar name={event.host.displayName} url={event.host.avatarUrl} />
      <Text style={styles.flex}>{t('event.hostedBy', { name: event.host.displayName })}</Text>
    </View>
  );

  return (
    <Screen
      edges={['bottom']}
      handle={page}
      onWindow={(window) => look({ window })}
      footer={sticks && !joinShown ? commitBar : null}
      refreshing={query.isRefetching}
      // The payment panel (spot, hold, waitlist offer) has its own queries.
      onRefresh={() => void Promise.all([query.refetch(), refreshPaidEvent(qc, event.id, slug)])}
    >
      {header}
      {s.banner && (
        <Notice
          message={s.banner}
          detail={event.status === 'cancelled_by_host' ? event.cancelReason : null}
        />
      )}
      <EventCover event={event} first={!s.banner} />

      <View style={styles.head}>
        <View style={styles.tight}>
          <Text variant="smallStrong" tone={s.live && !hasEnded(event, now) ? 'signal' : 'muted'}>
            {t('planCard.dateTime', {
              date: eventDay(event.startsAtLocal, event.timezone),
              time: eventTimes(event.startsAtLocal, event.endsAtLocal, event.timezone),
            })}
          </Text>
          {event.repeat !== 'none' && (
            <View style={styles.inline}>
              <ArrowsClockwise size={16} color={colors.textMuted} />
              <Text variant="small" tone="muted" style={styles.shrink}>
                {event.repeat === 'weekly' ? t('event.recurring') : t('event.recurringBiweekly')}
              </Text>
            </View>
          )}
          <Text variant="title">{event.title}</Text>
        </View>
        {/* Profiles and communities are for people who are signed in. */}
        {signedIn ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={t('event.hostedBy', { name: event.host.displayName })}
            onPress={() => openProfile(event.host.username)}
            style={({ pressed }) => pressed && styles.pressed}
          >
            {hostLine}
          </Pressable>
        ) : (
          hostLine
        )}
        {event.community &&
          (signedIn ? (
            <Button
              tone="quiet"
              flush
              accessibilityRole="link"
              label={t('event.inCommunity', { name: event.community.name })}
              onPress={() =>
                router.push({ pathname: '/c/[slug]', params: { slug: event.community!.slug } })
              }
            />
          ) : (
            <Text variant="smallStrong">
              {t('event.inCommunity', { name: event.community.name })}
            </Text>
          ))}
        {event.hostNote ? (
          <View style={styles.hostNote}>
            <Note by={event.host.displayName}>{event.hostNote}</Note>
          </View>
        ) : null}
        {event.tags.length > 0 && (
          <View style={styles.tags}>
            {event.tags.map((tag) => (
              // The link is a full target; the pill in it is smaller, as on a card.
              <Pressable
                key={tag.id}
                accessibilityRole="link"
                accessibilityLabel={tag.label}
                hitSlop={{ top: 2, bottom: 2 }}
                onPress={() => router.navigate({ pathname: '/explore', params: { tag: tag.slug } })}
                style={({ pressed }) => [styles.tag, pressed && styles.pressed]}
              >
                <Tag label={tag.label} />
              </Pressable>
            ))}
          </View>
        )}
      </View>

      {!s.calledOff && (
        <SummaryBox
          price={priceText(event, mine, now)}
          count={t('event.spots', { count: spots.taken, max: spots.max })}
          lines={countLines(event, mine, now)}
          promise={promisesNoCharge(event, mine, now)}
        />
      )}

      {/* The join section, once. The bar leads here. */}
      <View
        ref={join}
        style={styles.section}
        onLayout={(e) => look({ join: e.nativeEvent.layout })}
      >
        {refused && <JoinRefused key={refused} words={t(refused)} page={page} />}
        {event.visibility === 'approval' && !s.hosting && upcoming && (
          <Text ref={startRef} variant="small" tone="muted">
            {t('event.approvalNeeded')}
          </Text>
        )}
        {price && !s.hosting && signedIn ? (
          <PaidPanel event={event} joinable={s.joinable} invite={invite} startRef={startRef} />
        ) : (
          <>
            {price && !s.hosting && s.joinable && event.status === 'confirmed' && (
              <ChargeNow
                amountCents={price.allInCents}
                currency={price.currency}
                waitlist={spots.open === 0}
              />
            )}
            <JoinPanel
              event={event}
              state={s.panel}
              invite={invite}
              shareUrl={shareUrl}
              startRef={startRef}
            />
          </>
        )}
        {social.canGoQuietly && (
          <GoQuietly eventId={event.id} visibility={event.attendanceVisibility ?? 'friends'} />
        )}
        {social.canInvite && <InvitePanel eventId={event.id} />}
      </View>

      <Timeline steps={steps} />
      <Arrival note={event.arrivalNote} hostName={event.host.displayName} upcoming={upcoming} />

      {/* A cancelled or called-off event has nobody going: the list would count people whose
          money is on its way back. */}
      {!s.calledOff && (
        <View style={styles.section}>
          <SectionTitle>{t('eventPage.whosIn')}</SectionTitle>
          {going.count === 0 ? (
            <Text tone="muted">{t('event.noOneYet')}</Text>
          ) : going.named.length === 0 ? (
            <Text>{t('event.goingCount', { count: going.count })}</Text>
          ) : (
            <View style={styles.people}>
              {going.named.map((p) =>
                signedIn ? (
                  <Pressable
                    key={p.username}
                    accessibilityRole="link"
                    accessibilityLabel={p.displayName}
                    hitSlop={{ top: 2, bottom: 2 }}
                    onPress={() => openProfile(p.username)}
                    style={({ pressed }) => [styles.person, pressed && styles.pressed]}
                  >
                    <PersonChip name={p.displayName} url={p.avatarUrl} />
                  </Pressable>
                ) : (
                  <PersonChip key={p.username} name={p.displayName} url={p.avatarUrl} />
                ),
              )}
            </View>
          )}
          {s.moreCount > 0 && going.named.length > 0 && (
            <Text>{t('event.goingMore', { count: s.moreCount })}</Text>
          )}
          {s.quietCount > 0 && going.named.length > 0 && (
            <Text>{t('event.goingQuietly', { count: s.quietCount })}</Text>
          )}
          {upcoming && (
            <Text variant="small" tone="muted">
              {price
                ? t('eventPage.makesIt', { min: spots.min, max: spots.max })
                : t('eventPage.roomFor', { max: spots.max })}
            </Text>
          )}
        </View>
      )}

      <View style={styles.section}>
        <SectionTitle>{t('event.where')}</SectionTitle>
        <View style={styles.place}>
          {place ? (
            <MapPin size={22} color={colors.brand} weight="fill" />
          ) : (
            <LockSimple size={22} color={colors.accentPressed} />
          )}
          <View style={styles.placeWords}>
            <Text variant="bodyStrong">
              {place
                ? event.placePrivate
                  ? (event.placeName ?? place.name)
                  : place.name
                : event.placePrivate
                  ? (event.placeName ?? event.cityName)
                  : event.cityName}
            </Text>
            <Text variant="small" tone="muted">
              {place ? place.address : t('event.locationHidden')}
            </Text>
            {/* Only a booking the API reports as confirmed (ADR 0049). */}
            {place && event.venueConfirmed && (
              <Text variant="smallStrong">{t('venueBooking.eventConfirmed')}</Text>
            )}
            {place && (
              <Button
                tone="quiet"
                flush
                label={t('event.openMap')}
                onPress={() => {
                  // A private place's point is only the area, so its address is looked up.
                  const at = event.placePrivate
                    ? encodeURIComponent(place.address)
                    : `${place.lat},${place.lng}`;
                  void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${at}`);
                }}
              />
            )}
          </View>
        </View>
      </View>

      {(event.description || leaving) && (
        <View style={styles.section}>
          {event.description ? (
            <>
              <SectionTitle>{t('event.about')}</SectionTitle>
              <Text>{event.description}</Text>
            </>
          ) : null}
          {leaving && (
            <Text variant="small" tone="muted">
              {leaving}
            </Text>
          )}
        </View>
      )}

      {social.wasThere && <AfterEvent eventId={event.id} />}
      {/* ADR 0050: only people who were there and the host team, once the event is over. */}
      {signedIn && event.photos.canSee && (
        <RecapCard
          eventId={event.id}
          slug={slug}
          title={event.title}
          canAdd={event.photos.canAdd}
        />
      )}
      {/* ADR 0047: the API returns it only to the hosts and, after the event, to people who attended. */}
      {event.chatLink ? <ChatLinkButton link={event.chatLink} host={s.hosting} /> : null}

      {s.live && (
        <View style={styles.section}>
          <SectionTitle>{t('event.share')}</SectionTitle>
          <ShareButtons title={event.title} url={shareUrl} />
        </View>
      )}

      {signedIn && !s.hosting && event.status !== 'draft' && (
        <ReportButton flush target={{ type: 'event', id: event.id }} label={t('event.report')} />
      )}

      {!signedIn && (
        <View style={styles.newHere}>
          <View style={styles.newIcon}>
            <Info size={22} color={colors.accentPressed} />
          </View>
          <View style={styles.placeWords}>
            <Text variant="bodyStrong" accessibilityRole="header">
              {t('eventPage.newHere')}
            </Text>
            <Text variant="small">{t('eventPage.newHereBody')}</Text>
            <Button
              tone="quiet"
              flush
              label={t('eventPage.howItWorks')}
              onPress={() =>
                void WebBrowser.openBrowserAsync(
                  `${config.webUrl.replace(/\/+$/, '')}/help#go-no-go`,
                )
              }
            />
          </View>
        </View>
      )}

      {!sticks && !joinShown && commitBar}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  tight: { gap: space[1] },
  section: { gap: space[3] },
  head: { gap: space[3] },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  pressed: { opacity: 0.7 },
  host: { minHeight: tapTarget, flexDirection: 'row', alignItems: 'center', gap: space[3] },
  hostNote: { marginStart: space[8], paddingVertical: space[1] },
  tags: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space[2] },
  tag: { minHeight: tapTarget, justifyContent: 'center' },
  people: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  person: { maxWidth: '100%', minHeight: tapTarget, justifyContent: 'center' },
  place: { flexDirection: 'row', gap: space[3] },
  placeWords: { flex: 1, gap: 2, alignItems: 'flex-start' },
  newHere: {
    flexDirection: 'row',
    gap: space[4],
    paddingTop: space[6],
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  newIcon: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.accentSurface,
  },
  headerButton: {
    width: tapTarget,
    height: tapTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
