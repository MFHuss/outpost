import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { Stack, useIsFocused, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { CalendarPlus, Check, Clock, CreditCard, House } from 'phosphor-react-native';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import {
  buildWeek,
  confirmsJoin,
  deadline,
  eventDayTime,
  formatInZone,
  joinedMoment,
  leaveCost,
  moneyLine,
  stripDays,
} from '@outpost/validation';
import { Button, type ButtonTone } from '@/components/button';
import { SectionTitle } from '@/components/card';
import { cardLabel } from '@/components/card-entry';
import { EventCard } from '@/components/event-card';
import { NoPhoto } from '@/components/event-page';
import { GoQuietly } from '@/components/go-quietly';
import { InvitePanel } from '@/components/invite-panel';
import { LeaveFree } from '@/components/join-panel';
import { Notice } from '@/components/notice';
import { LeavePaid } from '@/components/paid-panel';
import { Screen } from '@/components/screen';
import { ShareButton, ShareButtons } from '@/components/share-buttons';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { WeekStrip } from '@/components/week-strip';
import { ApiRequestError } from '@/lib/api';
import { focusOn } from '@/lib/announce';
import { addToCalendar } from '@/lib/calendar';
import { config } from '@/lib/config';
import { wayToEventPage } from '@/lib/event-page';
import { eventShareUrl } from '@/lib/event-state';
import { eventDay } from '@/lib/format';
import { goHome } from '@/lib/go-home';
import { refreshPaidEvent, useCards, usePaidStanding } from '@/lib/payments';
import { useEvent, useMe } from '@/lib/queries';
import { useSessionStatus } from '@/lib/session';
import { colors, fontSize, paper, radius, space, tapTarget } from '@/lib/theme';

type Detail = Schemas['EventDetailDto'];
type Mine = Schemas['MyPaymentDto'];

const TIME = { hour: 'numeric', minute: '2-digit' } as const;
const SHORT_DATE = { weekday: 'short', month: 'short', day: 'numeric' } as const;

/**
 * Screen 4.5: the moment after joining. Nothing in the address says so: the API says who is
 * looking, each time. Someone who isn't going, or still has something to do about their card,
 * goes to the event page, which has every other state. The invite is never needed here: by now
 * the person is on the list.
 */
export default function JoinedScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const qc = useQueryClient();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const signedIn = useSessionStatus() === 'signedIn';
  // When the session ends with this open, the app starts again from Welcome by itself.
  const [cameSignedIn] = useState(signedIn);
  const query = useEvent(slug);
  const me = useMe();
  const event = query.data;
  const paid = usePaidStanding(event);

  const missing = query.error instanceof ApiRequestError && query.error.status === 404;
  // Nothing is decided from an answer that is being read again: it may be from before the join.
  const reading = query.isFetching || paid.reading;
  const failed = !event && query.isError && !missing;
  const profile = me.data?.profile;
  const isIn = !!event && confirmsJoin(event, paid.mine, new Date());
  const elsewhere =
    !signedIn || missing || (!!event && !reading && !isIn) || (!!me.data && !profile);

  // Another screen may be open over this one (the plan's own page, from its card).
  const focused = useIsFocused();
  const left = useRef(false);
  useEffect(() => {
    if (signedIn !== cameSignedIn || left.current) return;
    const way = wayToEventPage({ elsewhere, focused }, navigation.getState(), slug);
    if (!way) return;
    left.current = true;
    if (way === 'back') router.back();
    else router.replace({ pathname: '/e/[slug]', params: { slug } });
  }, [elsewhere, focused, cameSignedIn, signedIn, navigation, router, slug]);

  const ready = signedIn && !elsewhere && isIn && !!profile;
  return (
    <Screen
      edges={['bottom']}
      refreshing={query.isRefetching}
      onRefresh={
        event &&
        (() =>
          void Promise.all([
            query.refetch(),
            event.price ? refreshPaidEvent(qc, event.id, slug) : null,
          ]))
      }
    >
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
      {ready ? (
        <Joined event={event} name={profile.displayName} mine={paid.mine} />
      ) : failed || me.isLoadingError ? (
        <ErrorState onRetry={() => void Promise.all([query.refetch(), me.refetch()])} />
      ) : (
        <CardSkeletons count={1} />
      )}
    </Screen>
  );
}

/** Shown only to someone who is going (`confirmsJoin`). */
function Joined({ event, name, mine }: { event: Detail; name: string; mine: Mine | null }) {
  const [saved, setSaved] = useState(false);
  const now = new Date();
  const { form, decision, inWeek } = joinedMoment(event, now);
  const started = new Date(event.startsAt) <= now;
  const inviteOnly = event.visibility === 'invite_link';
  // An invite-only plan's address opens for nobody else: its link is the host's to give.
  const shareUrl = eventShareUrl(config.webUrl, event);
  const cost = leaveCost(event, mine, now);
  const youreIn = t('joined.title', { name });

  // A screen reader starts at the news, once the screen has slid in.
  const heading = useRef<View>(null);
  useEffect(() => {
    const timer = setTimeout(() => focusOn(heading.current), 400);
    return () => clearTimeout(timer);
  }, []);

  const calendar = (tone: ButtonTone) => (
    <View style={styles.gap}>
      <Button
        tone={tone}
        size="lg"
        block
        label={t('event.addToCalendar')}
        icon={<CalendarPlus size={20} color={tone === 'primary' ? colors.onAccent : colors.text} />}
        onPress={async () => setSaved((await addToCalendar(event, shareUrl)) === 'saved')}
      />
      <Notice tone="success" message={saved ? t('event.addedToCalendar') : null} />
    </View>
  );
  const invitePeople = event.guestsCanInvite && !started && <InvitePanel eventId={event.id} />;
  const moneyCard = event.price && mine && <MoneyCard line={moneyLine(event, mine)} mine={mine} />;

  return (
    <>
      {form === 'short' && decision ? (
        <>
          <View style={styles.gap}>
            {/* One heading, so the news and the number are read out together. */}
            <Heading
              headingRef={heading}
              kicker={youreIn}
              title={t(decision.needed === 1 ? 'joined.oneMore' : 'joined.moreNeeded', {
                count: event.spots.taken,
                need: decision.needed,
              })}
            />
            <Text tone="muted">
              {t('joined.needsBy', {
                title: event.title,
                count: decision.needed,
                when: deadline(decision.at, event.timezone, now) ?? '',
              })}
            </Text>
          </View>
          <View style={styles.section}>
            <SectionTitle>{t('joined.knowSomeone')}</SectionTitle>
            <LinkCard event={event} />
            {inviteOnly ? invitePeople : <ShareButtons title={event.title} url={shareUrl} />}
          </View>
          {moneyCard}
          <DecisionRow event={event} when={eventDayTime(decision.at, event.timezone)} />
          {calendar('secondary')}
        </>
      ) : (
        <>
          <View style={styles.gap}>
            <View style={styles.check}>
              <Check size={24} weight="bold" color={colors.onAccent} />
            </View>
            <Heading headingRef={heading} title={youreIn} />
            <Text style={styles.where}>
              {t(inWeek ? 'joined.inWeek' : 'joined.inPlans', { title: event.title })}
            </Text>
          </View>
          {inWeek && (
            <WeekStrip
              days={stripDays(buildWeek({ yours: [event], events: [], now }))}
              // Home has the rest of the week.
              onPick={goHome}
            />
          )}
          <Days event={event} decidedAt={decision?.at} />
          {moneyCard}
          <View style={styles.section}>
            {calendar('primary')}
            {inviteOnly ? (
              invitePeople
            ) : (
              <ShareButton
                title={event.title}
                url={shareUrl}
                label={t('joined.share')}
                size="lg"
                block
              />
            )}
          </View>
        </>
      )}
      <View style={styles.foot}>
        <GoQuietly eventId={event.id} visibility={event.attendanceVisibility ?? 'friends'} />
        {/* The API refuses leaving once it has started. */}
        {!started && (
          <View style={styles.leave}>
            {event.price ? (
              <LeavePaid event={event} />
            ) : (
              <LeaveFree event={event} label={t('event.leave')} />
            )}
            {cost && (
              <Text variant="small" tone="muted" style={styles.shrink}>
                {cost}
              </Text>
            )}
          </View>
        )}
      </View>
    </>
  );
}

function Heading({
  headingRef,
  kicker,
  title,
}: {
  headingRef: Ref<View>;
  kicker?: string;
  title: string;
}) {
  return (
    <View
      ref={headingRef}
      accessible
      accessibilityRole="header"
      accessibilityLabel={kicker ? `${kicker} ${title}` : title}
      style={styles.tight}
    >
      {kicker && (
        <Text variant="bodyStrong" tone="signal">
          {kicker}
        </Text>
      )}
      <Text variant="title">{title}</Text>
    </View>
  );
}

/** What has happened to the person's card, and which card it is. */
function MoneyCard({ line, mine }: { line: string; mine: Mine }) {
  const cards = useCards();
  const card = cards.data?.find((c) => c.id === mine.paymentMethodId);
  return (
    <View style={styles.money} accessible>
      <View style={[styles.circle, { backgroundColor: colors.accentSurface }]}>
        <CreditCard size={22} color={colors.accentPressed} />
      </View>
      <View style={styles.beside}>
        <Text variant="bodyStrong">{line}</Text>
        {card && (
          <Text variant="small" tone="muted">
            {cardLabel(card)}
          </Text>
        )}
      </View>
    </View>
  );
}

/** The plan as a friend would know it: the photo, the title, when, and who is in. */
function LinkCard({ event }: { event: Detail }) {
  const router = useRouter();
  const part = (opts: Intl.DateTimeFormatOptions) =>
    formatInZone(event.startsAtLocal, event.timezone, opts);
  const when = t('planCard.dateTime', { date: part(SHORT_DATE), time: part(TIME) });
  const count = t('event.spots', { count: event.spots.taken, max: event.spots.max });
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${event.title}. ${when} ${count}`}
      onPress={() => router.navigate({ pathname: '/e/[slug]', params: { slug: event.slug } })}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      {event.coverUrl ? (
        <Image
          source={{ uri: event.coverUrl }}
          contentFit="cover"
          accessible={false}
          style={styles.linkPhoto}
        />
      ) : (
        <NoPhoto event={event} style={styles.linkNoPhoto} />
      )}
      <View style={styles.linkWords}>
        <Text variant="bodyStrong">{event.title}</Text>
        <Text variant="small" tone="muted">
          {when}
        </Text>
        <Text variant="small" tone="muted">
          {count}
        </Text>
      </View>
    </Pressable>
  );
}

/** When it is decided, and how many are in so far. */
function DecisionRow({ event, when }: { event: Detail; when: string }) {
  const { taken, min } = event.spots;
  return (
    <View style={styles.decision} accessible>
      <View style={[styles.circle, { backgroundColor: colors.signalSurface }]}>
        <Clock size={22} color={colors.onSignalSurface} />
      </View>
      <View style={styles.beside}>
        <Text variant="smallStrong" tone="signal">
          {when}
        </Text>
        <Text variant="bodyStrong">{t('eventPage.decision')}</Text>
        <Text variant="small" tone="muted">
          {taken < min
            ? t('joined.decisionBody', { count: taken, min })
            : t('joined.decisionEnough')}
        </Text>
      </View>
    </View>
  );
}

/** The go/no-go and the plan, each under its day. */
function Days({ event, decidedAt }: { event: Detail; decidedAt?: string }) {
  const planDay = eventDay(event.startsAtLocal, event.timezone);
  const decisionDay = decidedAt && eventDay(decidedAt, event.timezone);
  const day = (title: string, children: ReactNode) => (
    <View style={styles.section}>
      <Text variant="subheading" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
  const decision = decidedAt && (
    <DecisionRow event={event} when={formatInZone(decidedAt, event.timezone, TIME)} />
  );
  return (
    <>
      {decisionDay && decisionDay !== planDay && day(decisionDay, decision)}
      {day(
        planDay,
        <>
          {decisionDay === planDay && decision}
          <EventCard event={event} variant="row" brief />
        </>,
      )}
    </>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space[2] },
  tight: { gap: space[1] },
  section: { gap: space[3] },
  where: { fontSize: fontSize.lg, lineHeight: 26 },
  shrink: { flexShrink: 1 },
  check: {
    width: 48,
    height: 48,
    marginBottom: space[1],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  circle: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  beside: { flex: 1, gap: 2 },
  money: { ...paper, flexDirection: 'row', gap: 14, padding: space[4] },
  decision: { flexDirection: 'row', gap: 14 },
  link: { ...paper, overflow: 'hidden' },
  pressed: { opacity: 0.7 },
  linkPhoto: { height: 150, backgroundColor: colors.surfaceMuted },
  linkNoPhoto: { minHeight: 110 },
  linkWords: { gap: 2, paddingHorizontal: space[4], paddingVertical: space[3] },
  foot: {
    gap: space[3],
    paddingTop: space[2],
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  leave: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space[4],
    rowGap: space[1],
    paddingTop: space[2],
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  headerButton: {
    width: tapTarget,
    height: tapTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
