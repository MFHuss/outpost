import { router } from 'expo-router';
import { MapPin } from 'phosphor-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { badgeFor, isJoinableNow, showsNoChargeNotice, type BadgeTone } from '@/lib/event-state';
import { dateBlock } from '@/lib/format';
import { money } from '@/lib/money';
import { paidSpotsMode } from '@/lib/paid-state';
import { isFinal, myPaymentKey } from '@/lib/payment-words';
import { colors, handRadius, radius, shadows, space } from '@/lib/theme';
import { Tag } from './chip';
import { Fastener, usePinning } from './pinning';
import { SpotsBar } from './spots-bar';
import { Text } from './text';

type Summary = Schemas['EventSummaryDto'];

const BADGE: Record<BadgeTone, { bg: string; fg: string }> = {
  success: { bg: colors.successSurface, fg: colors.success },
  muted: { bg: colors.surfaceMuted, fg: colors.textMuted },
  accent: { bg: colors.accentSurface, fg: colors.accentPressed },
};

/**
 * The hero element (design-system.md, rule 1): date block, place, who's in.
 * Everything shown is real data from the API; nothing is invented.
 */
export function EventCard({ event }: { event: Summary }) {
  const d = dateBlock(event.startsAtLocal, event.timezone);
  const badge = badgeFor(event);
  // The viewer's own payment, when there is something to say (the API sends null for hosts).
  const payKey = event.price
    ? myPaymentKey(event.viewer.paymentState, isFinal(event), event.viewer.paymentChecking)
    : null;
  const payNote = payKey ? t(payKey) : null;
  const place = event.placeName ?? event.cityName;
  const tags = event.tags.filter((tag) => tag.category !== 'activity').slice(0, 3);
  const pin = usePinning(`/e/${event.slug}`);

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${event.title}. ${d.weekday} ${d.month} ${d.day}, ${d.time}. ${place}.${badge ? ` ${badge.label}.` : ''}${payNote ? ` ${payNote}.` : ''}`}
      // Not <Link asChild>: it drops a style function, and the card loses its paper.
      onPress={() => router.navigate({ pathname: '/e/[slug]', params: { slug: event.slug } })}
      // Pinned to the board: a tilt (straight with reduce motion) and tape or a pin.
      style={({ pressed }) => [
        styles.card,
        { transform: pressed ? [] : pin.transform },
        pressed && styles.pressed,
      ]}
    >
      <Fastener tape={pin.tape} />
      <View style={styles.top}>
        <View style={styles.date} importantForAccessibility="no-hide-descendants">
          <Text variant="caption" style={styles.dateText}>
            {d.weekday.toUpperCase()}
          </Text>
          <Text variant="title" style={[styles.dateText, styles.dateDay]}>
            {d.day}
          </Text>
          <Text variant="caption" style={styles.dateText}>
            {d.month}
          </Text>
        </View>
        <View style={styles.body}>
          {badge && (
            <View style={[styles.badge, { backgroundColor: BADGE[badge.tone].bg }]}>
              <Text variant="caption" style={{ color: BADGE[badge.tone].fg }}>
                {badge.label}
              </Text>
            </View>
          )}
          <Text variant="subheading" numberOfLines={2}>
            {event.title}
          </Text>
          <Text variant="small" tone="muted">
            {d.time} ·{' '}
            {event.price ? money(event.price.allInCents, event.price.currency) : t('event.free')}
          </Text>
          <View style={styles.place}>
            <MapPin size={16} weight="fill" color={colors.pin} />
            <Text variant="small" tone="muted" numberOfLines={1} style={styles.flex}>
              {place}
            </Text>
          </View>
        </View>
      </View>
      {tags.length > 0 && (
        <View style={styles.tags}>
          {tags.map((tag) => (
            <Tag key={tag.id} label={tag.label} />
          ))}
        </View>
      )}
      <SpotsBar
        spots={event.spots}
        mode={paidSpotsMode(event)}
        waitlist={!!event.price}
        closed={!isJoinableNow(event)}
      />
      {payNote && <Text variant="smallStrong">{payNote}</Text>}
      {event.price && !event.viewer.paymentChecking && showsNoChargeNotice(event) && (
        <Text variant="caption" tone="muted">
          {t('event.chargeNotice')}
        </Text>
      )}
    </Pressable>
  );
}

export function EventList({ events }: { events: Summary[] }) {
  return (
    <View style={styles.list}>
      {events.map((e) => (
        <EventCard key={e.id} event={e} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[6], paddingTop: space[2] },
  card: {
    backgroundColor: colors.surface,
    ...handRadius,
    padding: space[4],
    gap: space[4],
    ...shadows.card,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  top: { flexDirection: 'row', gap: space[4] },
  date: {
    width: 64,
    paddingVertical: space[2],
    borderRadius: radius.sm,
    backgroundColor: colors.note,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateText: { color: colors.text },
  dateDay: { lineHeight: 30 },
  body: { flex: 1, gap: space[1] },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: radius.sm,
    paddingHorizontal: space[2],
    paddingVertical: 2,
  },
  place: { flexDirection: 'row', alignItems: 'center', gap: space[1] },
  flex: { flex: 1 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
