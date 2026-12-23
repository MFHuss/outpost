import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { FullScreen } from '@/components/full-screen';
import { Notice } from '@/components/notice';
import { OptionRow } from '@/components/option-row';
import { RecapGrid, RecapTile, useImageFailures } from '@/components/recap-tile';
import { RecapViewer } from '@/components/recap-viewer';
import { ReportSheet } from '@/components/report-sheet';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { ApiRequestError, errorKey } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { logWarning } from '@/lib/log';
import { refreshRecaps, uploadCalls, useRecapGallery } from '@/lib/recap-api';
import { usePrivateScreen } from '@/lib/private-screen';
import {
  addPhotos,
  discardPicked,
  dismissUpload,
  retryUpload,
  sessionMark,
  useUploads,
} from '@/lib/recap-queue';
import {
  addPanel,
  addPanelLine,
  audienceChoice,
  checkPoll,
  CLOCK_TICK_MS,
  emptyLine,
  oldestChecking,
  INTRO_SEEN_KEY,
  PHOTO_REPORT_REASONS,
} from '@/lib/recap-state';
import { canRetry, uploadLine, type Audience, type UploadItem } from '@/lib/recap-upload';
import { useEvent } from '@/lib/queries';
import { readSecure, writeSecure } from '@/lib/secure-store';
import { useSessionStatus } from '@/lib/session';
import { colors, radius, space } from '@/lib/theme';

/** Whether a picker error is the OS refusing access, from its code or message. */
function permissionRefused(e: unknown): boolean {
  const text = e instanceof Error ? `${(e as { code?: string }).code ?? ''} ${e.message}` : '';
  return /permission/i.test(text);
}

/**
 * Screen 4.14: the photos from one event, for the people who were there and the
 * host team. Your own photos show here in every state (checking, held, removed)
 * with a line only you can see.
 */
export default function EventPhotos() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const signedIn = useSessionStatus() === 'signedIn';
  const event = useEvent(slug);
  const eventId = event.data?.id;
  const title = event.data?.title ?? '';

  // Polling while one of your photos is being checked: every 3 seconds, for 2 minutes
  // (recap-api.ts). The clock here only moves the "Still checking" line and the panel.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const gallery = useRecapGallery(eventId, signedIn, true);
  const items = useMemo(() => gallery.data?.pages.flatMap((p) => p.items) ?? [], [gallery.data]);
  const poll = checkPoll(items, oldestChecking(items), now);

  const { refetch } = gallery;
  const images = useImageFailures(refetch);
  const failed = images.failed;
  const onImageError = images.onError;

  const [viewing, setViewing] = useState<number | null>(null);
  const [askCheck, setAskCheck] = useState(false);
  // Other people's photos: keep them out of the app switcher's picture.
  usePrivateScreen(true);

  const header = <Stack.Screen options={{ title: t('recap.title') }} />;
  if (!signedIn) {
    return (
      <Screen edges={['bottom']}>
        {header}
        <EmptyCard message={t('errors.api.not_at_event')}>
          <Button label={t('nav.signIn')} onPress={() => router.push('/sign-in')} />
        </EmptyCard>
      </Screen>
    );
  }
  if (event.isPending || (eventId && gallery.isPending)) {
    return (
      <Screen edges={['bottom']}>
        {header}
        <CardSkeletons count={2} />
      </Screen>
    );
  }
  const loadError = event.error ?? gallery.error;
  if (!event.data || (gallery.isLoadingError && !gallery.data)) {
    const gone = loadError instanceof ApiRequestError && loadError.status === 404;
    const refused = loadError instanceof ApiRequestError && loadError.status === 403;
    return (
      <Screen edges={['bottom']}>
        {header}
        {gone ? (
          <EmptyCard message={t('event.notFound')} />
        ) : refused ? (
          <EmptyCard message={tDynamic(errorKey(loadError))} />
        ) : (
          <ErrorState
            onRetry={() => {
              void event.refetch();
              void gallery.refetch();
            }}
          />
        )}
      </Screen>
    );
  }

  const g = gallery.data!.pages[0]!;
  const ended = new Date(event.data.endsAt).getTime() <= now;
  const panel = addPanel(g, new Date(now));

  return (
    <Screen
      edges={['bottom']}
      refreshing={gallery.isRefetching && !poll.poll}
      onRefresh={() => {
        images.reset();
        void refreshRecaps(qc);
      }}
    >
      {header}
      <Pressable
        accessibilityRole="link"
        onPress={() => router.navigate({ pathname: '/e/[slug]', params: { slug } })}
      >
        <Text variant="title">{title}</Text>
      </Pressable>

      {!ended ? (
        <Notice message={t('errors.api.event_not_over')} />
      ) : (
        <AddPanel
          eventId={event.data.id}
          panel={panel}
          timezone={event.data.timezone}
          community={audienceChoice(g)}
          quiet={g.viewerIsQuiet}
          onUploaded={() => void refreshRecaps(qc)}
        />
      )}

      {poll.stillChecking && <Notice message={t('recap.stillChecking')} />}

      {items.length === 0 ? (
        g.open ? (
          <Text tone="muted">{t(emptyLine(ended && panel.kind === 'open'))}</Text>
        ) : null
      ) : (
        <RecapGrid>
          {items.map((r, i) => (
            <RecapTile
              key={r.id}
              recap={r}
              title={title}
              index={i}
              count={items.length}
              failed={failed.has(r.id)}
              onError={onImageError}
              onOpen={() => setViewing(i)}
            />
          ))}
        </RecapGrid>
      )}
      {gallery.hasNextPage && (
        <Button
          tone="secondary"
          label={t('recap.more')}
          loading={gallery.isFetchingNextPage}
          onPress={() => void gallery.fetchNextPage()}
        />
      )}

      {g.open && (
        <View style={styles.block}>
          <Text variant="small" tone="muted">
            {t('recap.mayNotSeeAll')}
          </Text>
          <Button
            tone="quiet"
            label={t('recap.mayNotSeeAllAction')}
            onPress={() => setAskCheck(true)}
          />
        </View>
      )}

      <RecapViewer
        items={items}
        index={viewing}
        title={title}
        failed={(id) => failed.has(id)}
        onError={onImageError}
        onIndex={setViewing}
        onClose={() => setViewing(null)}
      />
      <ReportSheet
        visible={askCheck}
        target={{ type: 'event', id: event.data.id }}
        reasons={PHOTO_REPORT_REASONS}
        initialReason="photo_consent"
        onClose={() => setAskCheck(false)}
      />
    </Screen>
  );
}

type Panel = ReturnType<typeof addPanel>;

/** Adding photos: why not, or the audience choice, "Before you post", the picker and the uploads. */
function AddPanel({
  eventId,
  panel,
  timezone,
  community,
  quiet,
  onUploaded,
}: {
  eventId: string;
  panel: Panel;
  timezone: string;
  community: { name: string } | null;
  quiet: boolean;
  onUploaded: () => void;
}) {
  const uploads = useUploads(eventId);
  const [audience, setAudience] = useState<Audience>('guests');
  const [intro, setIntro] = useState(false);
  // Open the photo picker once the intro sheet is gone.
  const pickNext = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const [pickError, setPickError] = useState<'permission' | 'failed' | null>(null);
  const calls = useMemo(() => uploadCalls(eventId), [eventId]);

  const line = addPanelLine(panel);
  const inList = uploads.filter((u) => u.status !== 'refused').length;
  const left = panel.kind === 'open' ? Math.max(0, panel.remaining - inList) : 0;

  const pick = async () => {
    setPickError(null);
    // Before the picker opens: if the session ends while it is open, nothing is queued.
    const mark = sessionMark();
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: left,
        // No metadata is asked for: the app never reads the photo's location.
        exif: false,
        quality: 1,
      });
      if (result.canceled) return;
      // The picker has copied every chosen photo into the app's cache: delete the
      // ones over the number left at once, not at the next sweep.
      discardPicked(result.assets.slice(left).map((a) => a.uri));
      setPreparing(true);
      await addPhotos(
        eventId,
        result.assets.slice(0, left).map((a) => ({ uri: a.uri, width: a.width, height: a.height })),
        community ? audience : 'guests',
        calls,
        onUploaded,
        mark,
      );
    } catch (e) {
      logWarning('The photo picker failed', e);
      setPickError(permissionRefused(e) ? 'permission' : 'failed');
    } finally {
      setPreparing(false);
    }
  };

  const start = async () => {
    const seen = await readSecure(INTRO_SEEN_KEY).catch(() => null);
    if (seen) void pick();
    else setIntro(true);
  };

  return (
    <Card>
      {line ? (
        <Text>{t(line.key)}</Text>
      ) : panel.kind === 'open' ? (
        <>
          <Text variant="small" tone="muted">
            {t('recap.rules')}
          </Text>
          <Text variant="small">
            {t('recap.remaining', {
              count: left,
              date: shortDateTime(panel.closesAt, timezone),
            })}
          </Text>
          {community && (
            <View accessibilityRole="radiogroup" style={styles.block}>
              <Text variant="subheading">{t('recap.audienceLabel')}</Text>
              <OptionRow
                label={t('recap.audienceGuests')}
                selected={audience === 'guests'}
                onPress={() => setAudience('guests')}
              />
              <OptionRow
                label={t('recap.audienceCommunity', { name: community.name })}
                help={t('recap.audienceCommunityHelp')}
                selected={audience === 'community'}
                onPress={() => setAudience('community')}
              />
            </View>
          )}
          {quiet && (
            <Text variant="small" tone="muted">
              {t('recap.quietNote')}
            </Text>
          )}
          <Button
            label={t('recap.add')}
            disabled={left === 0}
            loading={preparing}
            onPress={() => void start()}
          />
          {preparing && (
            <Text variant="small" tone="muted" accessibilityLiveRegion="polite">
              {t('recap.preparing')}
            </Text>
          )}
          {pickError === 'permission' ? (
            <View style={styles.block}>
              <Notice tone="danger" message={t('recap.permissionDenied')} />
              <Button
                tone="secondary"
                label={t('recap.openSettings')}
                onPress={() => void Linking.openSettings()}
              />
            </View>
          ) : pickError === 'failed' ? (
            <Notice tone="danger" message={t('photo.failed')} />
          ) : null}
        </>
      ) : null}

      {uploads.map((u) => (
        <UploadRow
          key={u.key}
          item={u}
          onRetry={() => retryUpload(eventId, u.key, calls, onUploaded)}
          onDismiss={() => dismissUpload(eventId, u.key)}
        />
      ))}

      <IntroSheet
        visible={intro}
        onChoose={() => {
          setIntro(false);
          void writeSecure(INTRO_SEEN_KEY, '1').catch(() => {});
          // iOS drops a picker opened while the sheet is still sliding away.
          if (Platform.OS === 'ios') pickNext.current = true;
          else void pick();
        }}
        onClose={() => setIntro(false)}
        onDismissed={() => {
          if (!pickNext.current) return;
          pickNext.current = false;
          void pick();
        }}
      />
    </Card>
  );
}

/** A photo on its way: a local preview, what is happening, and retry or take it off the list. */
function UploadRow({
  item,
  onRetry,
  onDismiss,
}: {
  item: UploadItem;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const line = uploadLine(item);
  const message = line ? tDynamic(line.key) : '';
  return (
    <View style={styles.upload}>
      <Pressable
        accessibilityRole={canRetry(item) ? 'button' : undefined}
        accessibilityLabel={message}
        accessibilityLiveRegion="polite"
        disabled={!canRetry(item)}
        onPress={onRetry}
        style={styles.uploadMain}
      >
        {item.uri ? (
          // The prepared copy on this phone, never cached anywhere else.
          <Image
            source={{ uri: item.uri }}
            cachePolicy="none"
            style={styles.thumb}
            accessible={false}
          />
        ) : (
          <View style={styles.thumb} />
        )}
        <Text
          variant="small"
          tone={line?.tone === 'danger' ? 'danger' : 'muted'}
          style={styles.flex}
        >
          {message}
        </Text>
      </Pressable>
      {(item.status === 'failed' || item.status === 'refused') && (
        <Button tone="quiet" label={t('recap.dismiss')} onPress={onDismiss} />
      )}
    </View>
  );
}

/** "Before you post", once per person on this phone (forgotten on sign-out). */
function IntroSheet({
  visible,
  onChoose,
  onClose,
  onDismissed,
}: {
  visible: boolean;
  onChoose: () => void;
  onClose: () => void;
  /** iOS only: the sheet has finished sliding away. */
  onDismissed: () => void;
}) {
  return (
    <FullScreen
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      onDismiss={onDismissed}
    >
      <SafeAreaView style={styles.sheet} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={styles.sheetContent}>
          <Text variant="title">{t('recap.introTitle')}</Text>
          <Text>{t('recap.intro1')}</Text>
          <Text>{t('recap.intro2')}</Text>
          <Text>{t('recap.intro3')}</Text>
          <Text variant="small" tone="muted">
            {t('recap.rules')}
          </Text>
          <Button label={t('recap.introChoose')} onPress={onChoose} />
          <Button tone="quiet" label={t('recap.introNotNow')} onPress={onClose} />
        </ScrollView>
      </SafeAreaView>
    </FullScreen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[2] },
  flex: { flex: 1 },
  upload: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space[2],
    paddingVertical: space[2],
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  uploadMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[3], minWidth: 200 },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  sheet: { flex: 1, backgroundColor: colors.canvas },
  sheetContent: { padding: space[5], gap: space[4] },
});
