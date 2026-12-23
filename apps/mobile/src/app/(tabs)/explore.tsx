import * as Location from 'expo-location';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MagnifyingGlass, NavigationArrow } from 'phosphor-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FilterChip } from '@/components/chip';
import { EventList } from '@/components/event-card';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import {
  isFiltered,
  nowOnResume,
  NO_FILTERS,
  sameExploreQuery,
  roundCoordinate,
  WHEN_OPTIONS,
  type ExploreFilters,
  type When,
} from '@/lib/explore-query';
import { useAnnounce } from '@/lib/announce';
import { useExplore, useTags } from '@/lib/queries';
import {
  nextPageFailed,
  resultsAnnouncement,
  resultsLine,
  showsLoadError,
} from '@/lib/query-state';
import { colors, fontSize, fonts, handRadius, radius, space, tapTarget } from '@/lib/theme';

const WHEN_LABEL: Record<When, () => string> = {
  any: () => t('explore.anytime'),
  today: () => t('explore.today'),
  weekend: () => t('explore.weekend'),
  week: () => t('explore.week'),
};

/** Screens 3.1 to 3.4. A page at a time, soonest first; no endless feed. */
export default function Explore() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tag?: string }>();
  const [filters, setFilters] = useState<ExploreFilters>({
    ...NO_FILTERS,
    tag: params.tag ?? null,
  });
  const [draft, setDraft] = useState('');
  const [locationDenied, setLocationDenied] = useState(false);
  const [locating, setLocating] = useState(false);

  // A tag tapped on an event page arrives as ?tag= (also while this tab is already open).
  const [seenTag, setSeenTag] = useState(params.tag);
  if (params.tag !== seenTag) {
    setSeenTag(params.tag);
    if (params.tag) setFilters((f) => ({ ...f, tag: params.tag ?? null }));
  }

  // The moment the date range starts from, fixed while the filters stay the same, so
  // "Show more" and other re-renders keep the same query (and its loaded pages). A new
  // filter or a pull to refresh moves it on.
  const [now, setNow] = useState(() => new Date());
  const [nowFor, setNowFor] = useState(filters);
  if (nowFor !== filters) {
    setNowFor(filters);
    setNow(new Date());
  }

  // Coming back to the foreground moves the range on if the query would differ (a new
  // day under "Today"); otherwise the same moment stays, so "Show more" keeps its pages.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow((prev) => nowOnResume(prev));
    });
    return () => sub.remove();
  }, []);

  const page = useExplore(filters, now);
  function refresh() {
    const next = new Date();
    // A new range is a new query, which loads by itself; the same range needs a refetch.
    if (sameExploreQuery(filters, now, next)) void page.refetch();
    else setNow(next);
  }
  const tags = useTags();
  const clusters = (tags.data ?? []).filter(
    (tag) => tag.category === 'activity' && !tag.parentSlug,
  );
  const focus = (tags.data ?? []).filter(
    (tag) => ['culture_heritage', 'faith', 'language'].includes(tag.category) && !tag.parentSlug,
  );
  const activeTag = (tags.data ?? []).find((tag) => tag.slug === filters.tag);
  const items = page.data?.pages.flatMap((p) => p.items) ?? [];
  const results = resultsLine(items.length, page.hasNextPage);
  useAnnounce(nextPageFailed(page) ? t('common.moreFailed') : null);
  const filtered = isFiltered(filters);
  const said = resultsAnnouncement({
    loading: page.isPending,
    failed: showsLoadError(page),
    filtered,
    results,
  });
  useAnnounce(said && t(said.key, { count: said.count }));
  useAnnounce(locationDenied ? t('explore.locationDenied') : null);
  const update = (change: Partial<ExploreFilters>) => {
    // Once the tag is changed here, forget the ?tag= that brought it, so tapping the
    // same tag on an event page again applies it again.
    if ('tag' in change && params.tag) router.setParams({ tag: undefined });
    setFilters((f) => ({ ...f, ...change }));
  };

  /** Location is asked for only on this tap, and rounded to about 1 km. */
  async function toggleNearMe() {
    if (filters.near) {
      update({ near: null });
      return;
    }
    setLocating(true);
    // Cleared first, so a second refusal shows and is read out again.
    setLocationDenied(false);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationDenied(true);
        return;
      }
      const pos =
        (await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 })) ??
        (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      update({
        near: {
          lat: roundCoordinate(pos.coords.latitude),
          lng: roundCoordinate(pos.coords.longitude),
        },
      });
    } catch {
      setLocationDenied(true);
    } finally {
      setLocating(false);
    }
  }

  return (
    <Screen edges={[]} refreshing={page.isRefetching} onRefresh={refresh}>
      <Text variant="title">{activeTag?.label ?? t('explore.title')}</Text>

      <View style={styles.search} accessibilityRole="search">
        <TextInput
          accessibilityLabel={t('explore.searchLabel')}
          placeholder={t('explore.searchPlaceholder')}
          placeholderTextColor={colors.textDisabled}
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={() => update({ q: draft })}
          returnKeyType="search"
          maxLength={100}
          style={styles.searchInput}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('explore.search')}
          onPress={() => update({ q: draft })}
          style={styles.searchButton}
        >
          <MagnifyingGlass size={22} color={colors.text} />
        </Pressable>
      </View>

      <View style={styles.section}>
        <ChipRow label={t('explore.when')}>
          {WHEN_OPTIONS.map((w) => (
            <FilterChip
              key={w}
              label={WHEN_LABEL[w]()}
              selected={filters.when === w}
              onPress={() => update({ when: w })}
            />
          ))}
        </ChipRow>
        <View style={styles.nearMe}>
          <FilterChip
            label={filters.near ? t('explore.nearMeOn', { km: 15 }) : t('explore.nearMe')}
            selected={!!filters.near}
            onPress={() => void toggleNearMe()}
            icon={
              <NavigationArrow
                size={18}
                color={filters.near ? colors.onInverse : colors.text}
                weight={filters.near ? 'fill' : 'regular'}
              />
            }
          />
          {locating && <ActivityIndicator color={colors.accent} />}
        </View>
        {locationDenied && (
          <Text variant="small" tone="muted">
            {t('explore.locationDenied')}
          </Text>
        )}
      </View>

      <View style={styles.section}>
        <Text variant="subheading">{t('explore.clusters')}</Text>
        <ChipRow label={t('explore.clusters')}>
          <FilterChip
            label={t('explore.all')}
            selected={!filters.tag}
            onPress={() => update({ tag: null })}
          />
          {clusters.map((cl) => (
            <FilterChip
              key={cl.slug}
              label={cl.label}
              selected={filters.tag === cl.slug}
              onPress={() => update({ tag: cl.slug })}
            />
          ))}
        </ChipRow>
      </View>

      <View style={styles.section}>
        {filtered && !page.isPending && (
          <View style={styles.resultsHead}>
            <Text variant="smallStrong" tone="muted">
              {t(results.key, { count: results.count })}
            </Text>
            <Button
              tone="quiet"
              label={t('explore.clear')}
              onPress={() => {
                setDraft('');
                if (params.tag) router.setParams({ tag: undefined });
                setFilters(NO_FILTERS);
              }}
            />
          </View>
        )}
        {page.isPending ? (
          <CardSkeletons />
        ) : showsLoadError(page) ? (
          <ErrorState onRetry={() => void page.refetch()} />
        ) : items.length === 0 ? (
          <EmptyCard message={filtered ? t('explore.empty') : t('explore.emptyCity')} />
        ) : (
          <EventList events={items} />
        )}
        {page.hasNextPage && !showsLoadError(page) && (
          <View style={styles.more}>
            {nextPageFailed(page) && (
              <Text variant="small" tone="muted">
                {t('common.moreFailed')}
              </Text>
            )}
            <Button
              tone="secondary"
              label={nextPageFailed(page) ? t('common.retry') : t('explore.more')}
              loading={page.isFetchingNextPage}
              onPress={() => void page.fetchNextPage()}
            />
          </View>
        )}
      </View>

      {focus.length > 0 && (
        <View style={styles.people}>
          <Text variant="subheading">{t('explore.findYourPeople')}</Text>
          <Text variant="small" tone="muted">
            {t('explore.findYourPeopleBody')}
          </Text>
          <View style={styles.wrap}>
            {focus.map((tag) => (
              <FilterChip
                key={tag.slug}
                label={tag.label}
                selected={filters.tag === tag.slug}
                onPress={() => update({ tag: tag.slug })}
              />
            ))}
          </View>
        </View>
      )}
    </Screen>
  );
}

function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={label}
      contentContainerStyle={styles.chips}
      style={styles.chipScroll}
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', gap: space[2] },
  searchInput: {
    flex: 1,
    minHeight: 48,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: space[4],
    fontFamily: fonts.body,
    fontSize: fontSize.base,
    color: colors.text,
  },
  searchButton: {
    width: 48,
    minHeight: tapTarget,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: { gap: space[3] },
  chipScroll: { marginHorizontal: -space[5] },
  chips: { gap: space[2], paddingHorizontal: space[5], paddingVertical: space[1] },
  nearMe: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  resultsHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  more: { alignItems: 'center', gap: space[2] },
  people: {
    gap: space[3],
    padding: space[5],
    ...handRadius,
    backgroundColor: colors.note,
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
