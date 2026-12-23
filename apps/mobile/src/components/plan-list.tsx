// Plans as compact rows by day, and shelves to swipe, as on the web (components/plan-list.tsx there).
import { useState, type ReactElement } from 'react';
import {
  FlatList,
  RefreshControl,
  SectionList,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { groupByDay } from '@outpost/validation';
import { colors, space } from '@/lib/theme';
import { EventCard } from './event-card';
import { Text } from './text';

type Summary = Schemas['EventSummaryDto'];

/**
 * A page whose list is plans: days as headings with a row for each plan. It draws only what is
 * near the screen, so it stays smooth however many pages were loaded. The header, the footer and
 * `empty` scroll with it.
 */
export function PlanDays({
  events,
  byDay = true,
  showTags,
  header,
  footer,
  empty,
  onRefresh,
}: {
  /** Soonest first. */
  events: Summary[];
  /** Off for a list in another order (by distance): each row then gives its own date. */
  byDay?: boolean;
  /** For someone choosing: "Beginner friendly", who a plan is for. */
  showTags?: boolean;
  header?: ReactElement;
  footer?: ReactElement;
  empty: ReactElement;
  onRefresh: () => Promise<unknown>;
}) {
  // The spinner is for a pull only, not for every load behind the list.
  const [pulled, setPulled] = useState(false);
  const days = byDay ? groupByDay(events) : [{ day: '', events }];
  return (
    <SectionList
      sections={events.length ? days.map((d) => ({ title: d.day, data: d.events })) : []}
      keyExtractor={(e) => e.id}
      renderItem={({ item }) => (
        <EventCard event={item} variant="row" showDate={!byDay} showTags={showTags} />
      )}
      renderSectionHeader={({ section }) =>
        section.title ? (
          <View style={styles.day}>
            <Text variant="subheading" accessibilityRole="header">
              {section.title}
            </Text>
          </View>
        ) : null
      }
      renderSectionFooter={() => <View style={styles.dayEnd} />}
      ItemSeparatorComponent={RowGap}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={header}
      ListHeaderComponentStyle={styles.header}
      ListEmptyComponent={empty}
      ListFooterComponent={footer}
      ListFooterComponentStyle={styles.footer}
      style={styles.list}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={pulled}
          onRefresh={() => {
            setPulled(true);
            void onRefresh().finally(() => setPulled(false));
          }}
          tintColor={colors.accent}
          colors={[colors.accent]}
        />
      }
    />
  );
}

const RowGap = () => <View style={styles.rowGap} />;

const CARD = 272;

/** A few photo cards to swipe through, the edge of the next one showing. Nothing when empty. */
export function Shelf({ title, events }: { title: string; events: Summary[] }) {
  const { width } = useWindowDimensions();
  if (!events.length) return null;
  return (
    <View style={styles.shelf}>
      <Text variant="heading">{title}</Text>
      <FlatList
        horizontal
        data={events}
        keyExtractor={(e) => e.id}
        renderItem={({ item }) => (
          <View style={{ width: Math.min(CARD, width * 0.8) }}>
            <EventCard event={item} showDate />
          </View>
        )}
        showsHorizontalScrollIndicator={false}
        accessibilityLabel={title}
        style={styles.bleed}
        contentContainerStyle={styles.cards}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space[5], paddingBottom: space[10] },
  header: { paddingBottom: space[5] },
  footer: { paddingTop: space[3] },
  day: {
    paddingTop: space[5],
    paddingBottom: space[4],
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  dayEnd: { height: space[6] },
  rowGap: { height: space[6] },
  shelf: { gap: space[3] },
  // To the edges of the screen, past the page's margin.
  bleed: { marginHorizontal: -space[5] },
  cards: { gap: space[5], paddingHorizontal: space[5] },
});
