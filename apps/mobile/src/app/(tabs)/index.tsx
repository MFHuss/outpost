import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { EventList } from '@/components/event-card';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { useMe, usePlans } from '@/lib/queries';
import { space } from '@/lib/theme';

/**
 * Home is "your people" (screen 2.1), which needs friends and communities (M4).
 * Until then it shows what's coming up and says plainly what's missing.
 */
export default function Home() {
  const router = useRouter();
  const me = useMe();
  const going = usePlans('going');
  const hosting = usePlans('hosting');
  const loading = going.isPending || hosting.isPending;
  const failed = going.isError || hosting.isError;
  const next = [...(going.data ?? []), ...(hosting.data ?? [])]
    .filter((e) => e.status !== 'draft')
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, 4);

  return (
    <Screen
      edges={[]}
      refreshing={going.isRefetching || hosting.isRefetching}
      onRefresh={() => {
        void going.refetch();
        void hosting.refetch();
      }}
    >
      <Text variant="title">
        {t('home.greeting', { name: me.data?.profile?.displayName ?? '' })}
      </Text>
      <View style={styles.section}>
        <Text variant="heading">{t('home.nextUp')}</Text>
        {loading ? (
          <CardSkeletons count={2} />
        ) : failed ? (
          <ErrorState
            onRetry={() => {
              void going.refetch();
              void hosting.refetch();
            }}
          />
        ) : next.length ? (
          <EventList events={next} />
        ) : (
          <Text tone="muted">{t('home.nothingPlanned')}</Text>
        )}
        <Button
          tone={next.length ? 'secondary' : 'primary'}
          label={t('home.explore')}
          onPress={() => router.navigate('/explore')}
        />
      </View>
      <Text variant="small" tone="muted">
        {t('home.feedLater')}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[4] },
});
