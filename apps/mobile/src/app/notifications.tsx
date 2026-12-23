import { useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { ConfirmButton } from '@/components/confirm-button';
import { ErrorNotice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { useAnnounce } from '@/lib/announce';
import { api } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { notificationLabel, notificationPath, notificationText } from '@/lib/notification-text';
import { keys, useMarkAllRead, useNotifications, useSocialAction } from '@/lib/queries';
import { nextPageFailed, showsLoadError } from '@/lib/query-state';
import { setBlocked } from '@/lib/social-api';
import { colors, handRadius, radius, shadows, space } from '@/lib/theme';

type Notification = Schemas['NotificationDto'];

/** Screen 8.2. Chronological, no badges beyond "new". */
export default function Inbox() {
  const router = useRouter();
  const qc = useQueryClient();
  const list = useNotifications();
  const markAll = useMarkAllRead();
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  useAnnounce(nextPageFailed(list) ? t('common.moreFailed') : null);
  const unread = items.some((n) => !n.read);

  function open(n: Notification) {
    if (!n.read) {
      void api
        .POST('/v1/notifications/read', { body: { ids: [n.id] } })
        .then(() => qc.invalidateQueries({ queryKey: keys.notifications }));
    }
    const path = notificationPath(n);
    if (path) router.push(path as never);
  }

  return (
    <Screen edges={['bottom']} refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Stack.Screen
        options={{
          headerRight: unread
            ? () => (
                <Button
                  tone="quiet"
                  label={t('inbox.markAllRead')}
                  loading={markAll.isPending}
                  onPress={() => markAll.mutate()}
                />
              )
            : undefined,
        }}
      />
      {list.isPending ? (
        <CardSkeletons />
      ) : showsLoadError(list) ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyCard message={t('inbox.empty')} />
      ) : (
        <View style={styles.list}>
          {items.map((n, i) => (
            <View key={n.id} style={i > 0 && styles.divider}>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={notificationLabel(n, shortDateTime(n.createdAt))}
                onPress={() => open(n)}
                style={({ pressed }) => [
                  styles.row,
                  pressed && { backgroundColor: colors.surfaceMuted },
                ]}
              >
                <View style={[styles.dot, !n.read && styles.dotUnread]} />
                <View style={styles.flex}>
                  <Text variant={n.read ? 'body' : 'bodyStrong'}>{notificationText(n)}</Text>
                  <Text variant="small" tone="muted">
                    {shortDateTime(n.createdAt)}
                  </Text>
                </View>
              </Pressable>
              <BlockRequester n={n} />
            </View>
          ))}
        </View>
      )}
      {list.hasNextPage && !showsLoadError(list) && (
        <View style={styles.more}>
          {nextPageFailed(list) && (
            <Text variant="small" tone="muted">
              {t('common.moreFailed')}
            </Text>
          )}
          <Button
            tone="secondary"
            label={nextPageFailed(list) ? t('common.retry') : t('explore.more')}
            loading={list.isFetchingNextPage}
            onPress={() => void list.fetchNextPage()}
          />
        </View>
      )}
    </Screen>
  );
}

/**
 * A request can come from someone whose profile the host can't open (they
 * blocked the host): blocking them back works from the inbox item (D002).
 */
function BlockRequester({ n }: { n: Notification }) {
  const block = useSocialAction((username: string) => setBlocked({ username, blocked: true }));
  const username =
    (n.kind === 'join_request' || n.kind === 'community_request') && !n.payload.eventRemoved
      ? n.payload.personUsername
      : undefined;
  if (!username) return null;
  const name = n.payload.personName ?? '';
  return (
    <View style={styles.block}>
      <ErrorNotice error={block.error} />
      {block.isSuccess ? (
        <Text variant="small" tone="muted">
          {t('people.blocked', { name })}
        </Text>
      ) : (
        <ConfirmButton
          tone="quiet"
          label={t('people.blockPerson', { name })}
          question={t('people.blockConfirm', { name })}
          confirmLabel={t('people.block')}
          loading={block.isPending}
          onConfirm={() => block.mutate(username)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: space[4], paddingBottom: space[3], paddingLeft: 38 },
  list: {
    ...handRadius,
    backgroundColor: colors.surface,
    overflow: 'hidden',
    ...shadows.card,
  },
  row: { flexDirection: 'row', gap: space[3], padding: space[4], alignItems: 'flex-start' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  dot: { width: 10, height: 10, marginTop: 8, borderRadius: radius.pill },
  dotUnread: { backgroundColor: colors.accent },
  flex: { flex: 1, gap: space[1] },
  more: { alignItems: 'center', gap: space[2] },
});
