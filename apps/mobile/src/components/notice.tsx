import { StyleSheet, View } from 'react-native';
import { tDynamic } from '@outpost/i18n';
import { useAnnounceOnIos } from '@/lib/announce';
import { errorKey } from '@/lib/api';
import { colors, radius, space } from '@/lib/theme';
import { Text } from './text';

type Tone = 'danger' | 'neutral' | 'success';

const surfaces: Record<Tone, string> = {
  danger: colors.dangerSurface,
  neutral: colors.surfaceMuted,
  success: colors.successSurface,
};

/**
 * A short status or error line. Announced to screen readers when it appears: TalkBack reads
 * every one, VoiceOver the outcomes (a neutral one is usually part of the page).
 */
export function Notice({
  message,
  detail,
  tone = 'neutral',
}: {
  message?: string | null;
  detail?: string | null;
  tone?: Tone;
}) {
  useAnnounceOnIos(tone === 'neutral' ? null : (message ?? null));
  if (!message) return null;
  return (
    <View
      accessibilityRole={tone === 'danger' ? 'alert' : 'text'}
      accessibilityLiveRegion="polite"
      style={[styles.box, { backgroundColor: surfaces[tone] }]}
    >
      <Text
        variant="bodyStrong"
        tone={tone === 'danger' ? 'danger' : tone === 'success' ? 'success' : 'default'}
      >
        {message}
      </Text>
      {detail ? (
        <Text variant="small" tone="muted">
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radius.lg,
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    gap: space[1],
  },
});

/** The message for a failed API call, or nothing when there is no error. */
export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  return <Notice tone="danger" message={tDynamic(errorKey(error))} />;
}
