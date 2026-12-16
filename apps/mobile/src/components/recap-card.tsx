import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { useCommunityRecaps, useRecapGallery } from '@/lib/recap-api';
import { emptyLine, PREVIEW_COUNT } from '@/lib/recap-state';
import { space } from '@/lib/theme';
import { Button } from './button';
import { Card } from './card';
import { RecapGrid, RecapTile, useImageFailures } from './recap-tile';
import { RecapViewer } from './recap-viewer';
import { Text } from './text';

/**
 * The "Photos" part of the event page, after the event, for people who were there
 * and the host team (`photos.canSee`): the newest six and the way to the rest.
 */
export function RecapCard({
  eventId,
  slug,
  title,
  canAdd,
}: {
  eventId: string;
  slug: string;
  title: string;
  canAdd: boolean;
}) {
  const router = useRouter();
  const gallery = useRecapGallery(eventId, true);
  const { refetch } = gallery;
  const images = useImageFailures(refetch);
  const [viewing, setViewing] = useState<number | null>(null);
  const items = useMemo(
    () => (gallery.data?.pages[0]?.items ?? []).slice(0, PREVIEW_COUNT),
    [gallery.data],
  );
  // Nothing is shown until the API has answered: no empty state that might not be true.
  if (!gallery.data) return null;
  const open = () => router.push({ pathname: '/e/[slug]/photos', params: { slug } });

  return (
    <Card title={t('recap.title')}>
      {items.length === 0 ? (
        <Text tone="muted">{t(emptyLine(canAdd))}</Text>
      ) : (
        <RecapGrid>
          {items.map((r, i) => (
            <RecapTile
              key={r.id}
              recap={r}
              title={title}
              index={i}
              count={items.length}
              failed={images.failed.has(r.id)}
              onError={images.onError}
              onOpen={() => setViewing(i)}
            />
          ))}
        </RecapGrid>
      )}
      <View style={styles.row}>
        {canAdd && <Button label={t('recap.add')} onPress={open} />}
        {items.length > 0 && <Button tone="secondary" label={t('recap.seeAll')} onPress={open} />}
      </View>
      <RecapViewer
        items={items}
        index={viewing}
        title={title}
        failed={(id) => images.failed.has(id)}
        onError={images.onError}
        onIndex={setViewing}
        onClose={() => setViewing(null)}
      />
    </Card>
  );
}

/** Photos in the order given, gathered under their event, keeping each one's index. */
function groupByEvent<T extends { event: { slug: string; title: string } }>(items: T[]) {
  const groups = new Map<string, { event: T['event']; rows: number[] }>();
  items.forEach((r, i) => {
    const g = groups.get(r.event.slug) ?? { event: r.event, rows: [] as number[] };
    g.rows.push(i);
    groups.set(r.event.slug, g);
  });
  return [...groups.values()];
}

/**
 * "From past events" on a community page, for its members: photos their uploaders
 * shared with the community, 48 hours after posting. Hidden when there are none.
 */
export function CommunityRecaps({ slug }: { slug: string }) {
  const router = useRouter();
  const query = useCommunityRecaps(slug, true);
  const { refetch } = query;
  const images = useImageFailures(refetch);
  const [viewing, setViewing] = useState<number | null>(null);
  const items = query.data?.items ?? [];
  if (items.length === 0) return null;
  const viewed = viewing === null ? undefined : items[viewing];

  return (
    <View style={styles.section}>
      <Text variant="heading">{t('recap.communitySection')}</Text>
      {groupByEvent(items).map((g) => (
        <View key={g.event.slug} style={styles.section}>
          <Pressable
            accessibilityRole="link"
            onPress={() => router.push({ pathname: '/e/[slug]', params: { slug: g.event.slug } })}
          >
            <Text variant="bodyStrong">{t('recap.communityFrom', { title: g.event.title })}</Text>
          </Pressable>
          <RecapGrid>
            {g.rows.map((i) => (
              <RecapTile
                key={items[i]!.id}
                recap={items[i]!}
                title={g.event.title}
                index={i}
                count={items.length}
                failed={images.failed.has(items[i]!.id)}
                onError={images.onError}
                onOpen={() => setViewing(i)}
              />
            ))}
          </RecapGrid>
        </View>
      ))}
      <RecapViewer
        items={items}
        index={viewing}
        title={viewed?.event.title ?? ''}
        failed={(id) => images.failed.has(id)}
        onError={images.onError}
        onIndex={setViewing}
        onClose={() => setViewing(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[3] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
