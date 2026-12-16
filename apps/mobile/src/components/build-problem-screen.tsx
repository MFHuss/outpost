import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import type { ReleaseConfigProblem } from '@/lib/release-config';
import { colors, space } from '@/lib/theme';
import { Text } from './text';

/**
 * Shown instead of the app when a release build was made without Cognito or with a
 * plain http URL (mobile review MOB-5). Nothing behind it runs: no sign-in form that
 * cannot work and no request that could leave in cleartext. The code tells whoever
 * made the build which setting is wrong.
 */
export function BuildProblemScreen({ code }: { code: ReleaseConfigProblem }) {
  return (
    <View style={styles.wrap}>
      <Text variant="title">{t('buildProblem.title')}</Text>
      <Text>{t('buildProblem.body')}</Text>
      <Text tone="muted">{t('buildProblem.code', { code })}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    justifyContent: 'center',
    gap: space[4],
    padding: space[5],
    backgroundColor: colors.canvas,
  },
});
