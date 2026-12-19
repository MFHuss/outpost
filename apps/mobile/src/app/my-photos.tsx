import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { RecapGrid, RecapTile, useImageFailures } from '@/components/recap-tile';
import { RecapViewer } from '@/components/recap-viewer';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { usePrivateScreen } from '@/lib/private-screen';
import { refreshRecaps, useMyRecaps } from '@/lib/recap-api';
import type { MyRecap } from '@/lib/recap-state';
import { space } from '@/lib/theme';

/**
 * Every photo you added, in every state, grouped by event, even for events you
 * can no longer open. The place a "your photo was taken down" notice leads.
 */
export default function MyPhotos() {
  const router = useRouter();
  const qc = useQueryClient();
  const query = useMyRecaps();
  const { refetch } = query;
  const images = useImageFailures(refetch);
  const [viewing, setViewing] = useState<number | null>(null);
  // Photos of other people, too: keep them out of the app switcher's picture.
  usePrivateScreen(true);
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const groups = useMemo(() => {
    const byEvent = new Map<string, { event: MyRecap['event']; rows: number[] }>();
    items.forEach((r, i) => {
      const key = r.event?.slug ?? '';
      const group = byEvent.get(key) ?? { event: r.event, rows: [] };
      group.rows.push(i);
      byEvent.set(key, group);
    });
    return [...byEvent.values()];
  }, [items]);

  if (query.isPending) {
    return (
      <Screen edges={['bottom']}>
        <CardSkeletons count={2} />
      </Screen>
    );
  }
  if (query.isLoadingError) {
    return (
      <Screen edges={['bottom']}>
        <ErrorState onRetry={() => void query.refetch()} />
      </Screen>
    );
  }

  const viewed = viewing === null ? undefined : items[viewing];
  return (
    <Screen
      edges={['bottom']}
      refreshing={query.isRefetching}
      onRefresh={() => {
        images.reset();
        void refreshRecaps(qc);
      }}
    >
      {items.length === 0 ? (
        <EmptyCard message={t('recap.yourPhotosEmpty')} />
      ) : (
        groups.map((g) => (
          <View key={g.event?.slug ?? 'removed'} style={styles.group}>
            {g.event ? (
              <Pressable
                accessibilityRole="link"
                onPress={() =>
                  router.push({ pathname: '/e/[slug]/photos', params: { slug: g.event!.slug } })
                }
              >
                <Text variant="heading">{g.event.title}</Text>
              </Pressable>
            ) : (
              <Text variant="heading">{t('recap.eventGone')}</Text>
            )}
            <RecapGrid>
              {g.rows.map((i) => (
                <RecapTile
                  key={items[i]!.id}
                  recap={items[i]!}
                  title={g.event?.title ?? t('recap.eventGone')}
                  index={i}
                  count={items.length}
                  failed={images.failed.has(items[i]!.id)}
                  onError={images.onError}
                  onOpen={() => setViewing(i)}
                />
              ))}
            </RecapGrid>
          </View>
        ))
      )}
      {query.hasNextPage && (
        <Button
          tone="secondary"
          label={t('recap.more')}
          loading={query.isFetchingNextPage}
          onPress={() => void query.fetchNextPage()}
        />
      )}
      <RecapViewer
        items={items}
        index={viewing}
        title={viewed?.event?.title ?? t('recap.eventGone')}
        failed={(id) => images.failed.has(id)}
        onError={images.onError}
        onIndex={setViewing}
        onClose={() => setViewing(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[3] },
});
