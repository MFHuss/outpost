import { useRouter } from 'expo-router';
import { UsersThree } from 'phosphor-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { friendsLine, roleBadge } from '@/lib/social';
import { colors, handRadius, radius, shadows, space } from '@/lib/theme';
import { Fastener, usePinning } from './pinning';
import { Text } from './text';

type Summary = Schemas['CommunitySummaryDto'];

/** Explore's list, "yours" and "People here also go to" (screens 3.1, 3.6, 6.1). */
export function CommunityCard({ community: c }: { community: Summary }) {
  const router = useRouter();
  const friends = friendsLine(c.friendsInIt);
  const badge = roleBadge(c.viewer.role);
  const pin = usePinning(`/c/${c.slug}`);
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => router.push(`/c/${encodeURIComponent(c.slug)}` as never)}
      // Pinned like an event card (ADR 0028).
      style={({ pressed }) => [
        styles.card,
        { transform: pressed ? [] : pin.transform },
        pressed && { backgroundColor: colors.surfaceMuted },
      ]}
    >
      <Fastener tape={pin.tape} />
      <View
        style={styles.cover}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <UsersThree size={28} color={colors.accentPressed} />
      </View>
      <View style={styles.body}>
        <Text variant="subheading">{c.name}</Text>
        <Text variant="small" tone="muted">
          {t('community.membersCount', { count: c.memberCount })}
          {c.neighbourhood ? ` · ${c.neighbourhood}` : ''}
        </Text>
        {friends ? <Text variant="small">{friends}</Text> : null}
        {badge ? (
          <Text variant="smallStrong" tone="accent">
            {badge}
          </Text>
        ) : null}
        {!friends && !badge && c.tags.length > 0 ? (
          <Text variant="small" tone="muted" numberOfLines={1}>
            {c.tags
              .slice(0, 3)
              .map((tag) => tag.label)
              .join(' · ')}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export function CommunityList({ communities }: { communities: Summary[] }) {
  return (
    <View style={styles.list}>
      {communities.map((c) => (
        <CommunityCard key={c.id} community={c} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[6], paddingTop: space[2] },
  card: {
    flexDirection: 'row',
    gap: space[4],
    padding: space[4],
    ...handRadius,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  cover: {
    width: 64,
    height: 64,
    borderRadius: radius.sm,
    backgroundColor: colors.note,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, gap: 2 },
});
