import { useRouter } from 'expo-router';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { StyleSheet, View, type Text as RNText } from 'react-native';
import { t, tDynamic } from '@outpost/i18n';
import { stripDays, todayIn } from '@outpost/validation';
import { Agenda, Picks, WeekSkeleton, type DayHeadings } from '@/components/agenda';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import {
  Announcements,
  Communities,
  Later,
  OpenToPlans,
  SectionHead,
} from '@/components/home-sections';
import { ErrorNotice } from '@/components/notice';
import { Screen, useGoTo } from '@/components/screen';
import { ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { WeekStrip } from '@/components/week-strip';
import { useAnnounceOnIos } from '@/lib/announce';
import { errorKey } from '@/lib/api';
import { CITY_TIME_ZONE } from '@/lib/format';
import { fullDate, homeWeek } from '@/lib/home-week';
import { useCommunities, useHome } from '@/lib/queries';
import { refused, showsLoadError } from '@/lib/query-state';
import { colors, space } from '@/lib/theme';
import { useNow } from '@/lib/use-now';

type Week = ReturnType<typeof homeWeek>;

/**
 * Screen 2.1, "Your week" (ADR 0062): the person's own plans and their people's, by day, and it
 * ends. The rules are lib/home-week.ts, shared in spirit and in words with the web's Home.
 */
export default function Home() {
  const home = useHome();
  // Only a new person is offered some. Without them there is still the way to all communities.
  const communities = useCommunities('', '', !!home.data?.newHere);
  const clock = useNow(() => void home.refetch());
  // Never behind the answer on the screen: a plan it leaves out may have started since.
  const now = new Date(Math.max(clock.getTime(), home.dataUpdatedAt));
  const [pulling, setPulling] = useState(false);
  const [followed, setFollowed] = useState<string>();
  const headings = useRef(new Map<string, View | null>());
  useAnnounceOnIos(home.isRefetchError ? tDynamic(errorKey(home.error)) : null);

  if (home.isPending || (home.data?.newHere && communities.isPending)) {
    return (
      <Screen edges={[]}>
        <Title date={todayIn(CITY_TIME_ZONE, now)} />
        <WeekSkeleton />
      </Screen>
    );
  }
  // Only when nothing loaded, or the API refuses: a failed refetch keeps what is on screen.
  if (!home.data || showsLoadError(home, refused(home.error))) {
    return (
      <Screen edges={[]}>
        <Title date={todayIn(CITY_TIME_ZONE, now)} />
        <ErrorState onRetry={() => void home.refetch()} />
      </Screen>
    );
  }

  const { openToPlans, announcements } = home.data;
  const week = homeWeek(home.data, communities.data ?? [], now);
  return (
    <Screen
      edges={[]}
      // The spinner is for a pull only. Home also loads again by itself, and that stays quiet.
      refreshing={pulling}
      onRefresh={() => {
        setPulling(true);
        void Promise.all([home.refetch(), week.dayOne && communities.refetch()]).finally(() =>
          setPulling(false),
        );
      }}
    >
      {/* What is below may be old, so say so. */}
      <ErrorNotice error={home.error} />
      {followed && <Followed name={followed} />}
      {week.dayOne ? (
        <DayOne week={week} headings={headings} onFollowed={setFollowed} />
      ) : (
        <View style={styles.parts}>
          <View style={styles.week}>
            <WeekTop week={week} headings={headings} />
            <Agenda days={week.days} now={now} headings={headings} />
          </View>
          <Later events={week.later} />
          <OpenToPlans open={openToPlans} now={now} />
          <Announcements announcements={announcements} />
          <Communities
            communities={week.communities}
            title={t('week.communitiesOnly')}
            onFollowed={setFollowed}
          />
          <End peopleCount={week.peopleCount} />
        </View>
      )}
    </Screen>
  );
}

function Title({ date }: { date: string }) {
  return (
    <View>
      <Text variant="smallStrong" tone="muted">
        {fullDate(date)}
      </Text>
      <Text variant="title">{t('week.title')}</Text>
    </View>
  );
}

/** The title and the strip, which leads to the days under it. */
function WeekTop({
  week,
  headings,
  firstSteps,
}: {
  week: Week;
  headings: DayHeadings;
  /** Where a day leads on day one, when nothing is on it. */
  firstSteps?: RefObject<View | null>;
}) {
  const goTo = useGoTo();
  return (
    <>
      <Title date={week.today} />
      <WeekStrip
        days={stripDays(week)}
        onPick={(date) => goTo(headings.current.get(date) ?? firstSteps?.current ?? null)}
      />
    </>
  );
}

/** No friends, no communities and no plans: an honest empty week, then ways to start. */
function DayOne({
  week,
  headings,
  onFollowed,
}: {
  week: Week;
  headings: DayHeadings;
  onFollowed: (name: string) => void;
}) {
  const router = useRouter();
  const firstSteps = useRef<View & RNText>(null);
  const offered = week.pickDays.length > 0;
  const some = offered || week.communities.length > 0;
  return (
    <View style={styles.parts}>
      <View style={styles.week}>
        <WeekTop week={week} headings={headings} firstSteps={firstSteps} />
        {some && <Text>{t('week.dayOne')}</Text>}
        {offered && (
          <View style={styles.picks}>
            <SectionHead
              title={t('week.picksTitle')}
              body={t('week.picksBody')}
              titleRef={firstSteps}
            />
            <Picks days={week.pickDays} reasons={week.pickReasons} headings={headings} />
          </View>
        )}
      </View>
      <Communities
        communities={week.communities}
        title={t(offered ? 'week.communitiesTitle' : 'week.communitiesOnly')}
        titleRef={offered ? undefined : firstSteps}
        onFollowed={onFollowed}
      />
      {some ? (
        <Button
          tone="secondary"
          size="lg"
          block
          label={t('week.seeExplore')}
          onPress={() => router.navigate('/explore')}
        />
      ) : (
        <Card tone="warm">
          <Text ref={firstSteps}>{t('home.newHere')}</Text>
          <View style={styles.wrap}>
            <Button label={t('home.findCommunities')} onPress={() => router.push('/c')} />
            <Button
              tone="secondary"
              label={t('home.explore')}
              onPress={() => router.navigate('/explore')}
            />
          </View>
        </Card>
      )}
    </View>
  );
}

/**
 * Following from Home turns day one into the person's own week, and the button they pressed goes
 * with it. This says what happened, brings it into view and takes the screen reader along.
 */
function Followed({ name }: { name: string }) {
  const goTo = useGoTo();
  const box = useRef<View>(null);
  useEffect(() => goTo(box.current), [goTo, name]);
  return (
    <View ref={box} accessible>
      <Card tone="warm">
        <Text>{t('week.nowFollowing', { name })}</Text>
      </Card>
    </View>
  );
}

function End({ peopleCount }: { peopleCount: number }) {
  const router = useRouter();
  return (
    <View style={styles.end}>
      <Text variant="bodyStrong" style={styles.centred}>
        {peopleCount ? t('week.endCount', { count: peopleCount }) : t('week.end')}
      </Text>
      <View style={styles.endButton}>
        <Button
          tone="secondary"
          label={t('home.explore')}
          onPress={() => router.navigate('/explore')}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  parts: { gap: space[10] },
  week: { gap: space[6] },
  picks: { gap: space[5], marginTop: space[4] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  end: {
    gap: space[4],
    paddingTop: space[8],
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  centred: { textAlign: 'center' },
  endButton: { flexDirection: 'row', justifyContent: 'center' },
});
