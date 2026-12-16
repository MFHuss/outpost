import { Image } from 'expo-image';
import { ImageBroken } from 'phosphor-react-native';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import {
  altLine,
  creditLine,
  imageFailure,
  showsImage,
  stateLine,
  type Recap,
} from '@/lib/recap-state';
import { colors, radius, shadows, space } from '@/lib/theme';
import { Text } from './text';

/**
 * A recap photo. The link is signed and lasts 15 minutes, so it is decoded into
 * memory only (`cachePolicy="memory"`, emptied on sign-out) and never written to
 * the disk cache. `onError` lets the screen fetch new links once.
 */
export function RecapImage({
  recap,
  title,
  fit = 'cover',
  failed,
  onError,
}: {
  recap: Recap;
  title: string;
  fit?: 'cover' | 'contain';
  failed: boolean;
  onError: (recapId: string) => void;
}) {
  const alt = altLine(recap, title);
  if (failed || !showsImage(recap)) {
    return (
      <View style={[styles.fill, styles.placeholder]} accessibilityLabel={t(alt.key, alt.values)}>
        {failed ? (
          <>
            <ImageBroken size={28} color={colors.textMuted} />
            <Text variant="small" tone="muted" style={styles.center}>
              {t('recap.loadFailed')}
            </Text>
          </>
        ) : null}
      </View>
    );
  }
  return (
    <Image
      source={{ uri: recap.url! }}
      cachePolicy="memory"
      // The same photo keeps its decoded copy when the gallery brings a new link.
      recyclingKey={recap.id}
      contentFit={fit}
      style={styles.fill}
      accessible
      accessibilityLabel={t(alt.key, alt.values)}
      onError={() => onError(recap.id)}
    />
  );
}

/**
 * One photo in a grid: a plain print on the board, with the uploader's credit or,
 * on your own photo, the state only you can see. Tapping opens the viewer.
 */
export function RecapTile({
  recap,
  title,
  index,
  count,
  failed,
  onError,
  onOpen,
}: {
  recap: Recap;
  title: string;
  index: number;
  count: number;
  failed: boolean;
  onError: (recapId: string) => void;
  onOpen: () => void;
}) {
  const state = stateLine(recap);
  const credit = creditLine(recap);
  const alt = altLine(recap, title);
  const label = [
    t('recap.open', { index: index + 1, count }),
    t(alt.key, alt.values),
    state ? t(state.key) : null,
  ]
    .filter(Boolean)
    .join('. ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onOpen}
      style={({ pressed }) => [styles.print, pressed && styles.pressed]}
    >
      <View style={styles.frame} importantForAccessibility="no-hide-descendants">
        <RecapImage recap={recap} title={title} failed={failed} onError={onError} />
      </View>
      <Text
        variant="small"
        tone={state ? 'default' : 'muted'}
        numberOfLines={3}
        importantForAccessibility="no"
      >
        {state ? t(state.key) : t(credit.key, credit.values)}
      </Text>
    </Pressable>
  );
}

/**
 * A photo that won't load has probably outlived its 15-minute link: fetch the
 * gallery once for new links, and show the error only if it fails again soon after.
 */
export function useImageFailures(refetch: () => unknown) {
  const refetchedAt = useRef(new Map<string, number>());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const onError = useCallback(
    (id: string) => {
      const at = Date.now();
      if (imageFailure(id, refetchedAt.current, at) === 'refetch') {
        refetchedAt.current.set(id, at);
        void refetch();
      } else {
        setFailed((s) => new Set(s).add(id));
      }
    },
    [refetch],
  );
  const reset = useCallback(() => {
    refetchedAt.current.clear();
    setFailed(new Set());
  }, []);
  return { failed, onError, reset };
}

/** Tiles two to a row; text grows with the phone's text size, the photos keep their square. */
export function RecapGrid({ children }: { children: ReactNode }) {
  return <View style={styles.grid}>{children}</View>;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[3] },
  print: {
    width: '47%',
    flexGrow: 1,
    maxWidth: '50%',
    gap: space[2],
    padding: space[2],
    paddingBottom: space[3],
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  pressed: { opacity: 0.85 },
  frame: { aspectRatio: 1, overflow: 'hidden', backgroundColor: colors.surfaceMuted },
  fill: { flex: 1, width: '100%', height: '100%' },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[2],
    padding: space[2],
    backgroundColor: colors.surfaceMuted,
  },
  center: { textAlign: 'center' },
});
