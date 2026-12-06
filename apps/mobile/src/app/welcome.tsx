import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Wordmark } from '@/components/wordmark';
import { colors, space } from '@/lib/theme';

/** Screen 1.1. */
export default function Welcome() {
  const router = useRouter();
  const { signIn } = useLocalSearchParams<{ signIn?: string }>();
  const error =
    signIn === 'failed'
      ? t('signIn.failed')
      : signIn === 'conflict'
        ? t('errors.emailInUseOtherMethod')
        : null;

  return (
    <Screen>
      <Wordmark />
      <View style={styles.hero}>
        <Text variant="subheading" tone="accent">
          {t('brand.tagline')}
        </Text>
        <Text variant="display">{t('welcome.title')}</Text>
        <Text variant="body" tone="muted" style={styles.lead}>
          {t('welcome.body')}
        </Text>
        <View style={styles.promise}>
          <Text variant="bodyStrong">{t('welcome.promise')}</Text>
        </View>
      </View>
      <View style={styles.actions}>
        <Notice tone="danger" message={error} />
        <Button
          size="lg"
          block
          label={t('welcome.getStarted')}
          onPress={() => router.push('/sign-in')}
        />
        <Button
          size="lg"
          block
          tone="secondary"
          label={t('welcome.signIn')}
          onPress={() => router.push('/sign-in')}
        />
      </View>
      <Text variant="small" tone="muted">
        {t('welcome.madeIn')}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: space[4], marginTop: space[10] },
  lead: { fontSize: 18, lineHeight: 28 },
  promise: { borderLeftWidth: 4, borderLeftColor: colors.moss600, paddingLeft: space[3] },
  actions: { gap: space[3], marginTop: space[4] },
});
