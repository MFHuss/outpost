import { useRouter } from 'expo-router';
import { CheckCircle, Megaphone } from 'phosphor-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { EventList } from '@/components/event-card';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { shortDateTime } from '@/lib/format';
import { useHome, useMe } from '@/lib/queries';
import { colors, space } from '@/lib/theme';

/** Your own plans shown before "See all your plans". */
const YOURS_SHOWN = 3;

/**
 * Screen 2.1, "your people": friends' plans and your communities' events,
 * soonest first, with no ranking. The feed ends (social-model.md).
 */
export default function Home() {
  const router = useRouter();
  const me = useMe();
  const home = useHome();
  const greeting = t('home.greeting', { name: me.data?.profile?.displayName ?? '' });

  if (home.isPending) {
    return (
      <Screen edges={[]}>
        <Text variant="title">{greeting}</Text>
        <CardSkeletons count={3} />
      </Screen>
    );
  }
  // Only when nothing loaded: a failed background refetch keeps what is on screen.
  if (home.isLoadingError) {
    return (
      <Screen edges={[]}>
        <Text variant="title">{greeting}</Text>
        <ErrorState onRetry={() => void home.refetch()} />
      </Screen>
    );
  }

  const { events, announcements, openToPlans: open, newHere } = home.data;
  const yours = home.data.yours.filter((e) => e.status !== 'draft');

  return (
    <Screen edges={[]} refreshing={home.isRefetching} onRefresh={() => void home.refetch()}>
      <Text variant="title">{greeting}</Text>

      {newHere && (
        <Card tone="warm">
          <Text>{t('home.newHere')}</Text>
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

      {yours.length > 0 && (
        <View style={styles.section}>
          <Text variant="heading">{t('home.yourPlans')}</Text>
          <EventList events={yours.slice(0, YOURS_SHOWN)} />
          {yours.length > YOURS_SHOWN && (
            <Button
              tone="quiet"
              label={t('home.seeYourPlans')}
              onPress={() => router.navigate('/plans')}
            />
          )}
        </View>
      )}

      {open.length > 0 && (
        <View style={styles.section}>
          <Text variant="heading">{t('home.openToPlans')}</Text>
          {open.map((o) => (
            <Pressable
              key={o.person.username}
              accessibilityRole="link"
              onPress={() => router.push(`/u/${encodeURIComponent(o.person.username)}` as never)}
              style={({ pressed }) => [styles.note, pressed && { backgroundColor: colors.canvas }]}
            >
              <View style={styles.noteHead}>
                <Avatar name={o.person.displayName} size={36} />
                <View style={styles.flex}>
                  <Text variant="bodyStrong">{o.person.displayName}</Text>
                  <Text variant="small" tone="muted">
                    {t('home.openUntil', { when: shortDateTime(o.until) })}
                  </Text>
                </View>
              </View>
              <Text>{o.text}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {!newHere && (
        <View style={styles.section}>
          <Text variant="heading">{t('home.fromYourPeople')}</Text>
          {events.length ? (
            <EventList events={events} />
          ) : (
            <Text tone="muted">{t('home.nothingFromPeople')}</Text>
          )}
        </View>
      )}

      {announcements.length > 0 && (
        <View style={styles.section}>
          <View style={styles.inline}>
            <Megaphone size={24} color={colors.text} />
            <Text variant="heading">{t('community.announcements')}</Text>
          </View>
          {announcements.map((a) => (
            <View key={a.id} style={styles.note}>
              <Pressable
                accessibilityRole="link"
                onPress={() => router.push(`/c/${encodeURIComponent(a.community.slug)}` as never)}
              >
                <Text variant="smallStrong">
                  {t('home.announcement', { community: a.community.name })}
                  <Text variant="small" tone="muted">
                    {` · ${shortDateTime(a.createdAt)}`}
                  </Text>
                </Text>
              </Pressable>
              <Text>{a.body}</Text>
            </View>
          ))}
        </View>
      )}

      {!newHere && (
        <>
          <View style={styles.caughtUp} accessibilityRole="text">
            <CheckCircle size={22} weight="fill" color={colors.success} />
            <Text tone="muted" style={styles.flex}>
              {events.length
                ? t('home.caughtUpCount', { count: events.length })
                : t('home.caughtUp')}
            </Text>
          </View>
          <View style={styles.wrap}>
            <Button
              tone="secondary"
              label={t('home.explore')}
              onPress={() => router.navigate('/explore')}
            />
            <Button
              tone="secondary"
              label={t('home.findCommunities')}
              onPress={() => router.push('/c')}
            />
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[4] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  flex: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  note: {
    gap: space[2],
    padding: space[4],
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  noteHead: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  caughtUp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingTop: space[4],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
});
