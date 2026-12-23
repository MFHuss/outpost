import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { BellRinging } from 'phosphor-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { OnboardingShell } from '@/components/onboarding-shell';
import { takePendingPath } from '@/lib/auth';
import { keys } from '@/lib/queries';
import { permissionState, registerIfNotYet, requestAndRegister } from '@/lib/push';
import { colors, radius, space } from '@/lib/theme';
import { t } from '@outpost/i18n';

/** Screen 1.9. Asked once, after onboarding, with a plain promise about what we send. */
export default function NotificationsStep() {
  const router = useRouter();
  const qc = useQueryClient();
  const [denied, setDenied] = useState(false);
  const [pending, setPending] = useState(false);

  const finish = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: keys.me });
    // Onboarding is done, so the API now takes the push token. A saved event link
    // below opens without the tabs, so register here too.
    void registerIfNotYet().catch(() => {});
    router.replace((takePendingPath() ?? '/') as never);
  }, [qc, router]);

  // Already answered, or not a phone: nothing to ask.
  useEffect(() => {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
      void finish();
      return;
    }
    void permissionState().then((state) => {
      if (state !== 'undetermined') void finish();
    });
  }, [finish]);

  async function allow() {
    setPending(true);
    const result = await requestAndRegister();
    setPending(false);
    if (result.status === 'denied') setDenied(true);
    else await finish();
  }

  return (
    <OnboardingShell
      title={t('onboarding.push.title')}
      body={t('onboarding.push.body')}
      footer={
        <View style={styles.footer}>
          {denied ? (
            <Button size="lg" block label={t('onboarding.push.later')} onPress={finish} />
          ) : (
            <>
              <Button
                size="lg"
                block
                label={t('onboarding.push.allow')}
                loading={pending}
                onPress={allow}
              />
              <Button tone="quiet" label={t('onboarding.push.later')} onPress={finish} />
            </>
          )}
        </View>
      }
    >
      <View
        style={styles.icon}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <BellRinging size={48} color={colors.accent} weight="duotone" />
      </View>
      <Notice message={denied ? t('onboarding.push.denied') : null} />
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space[2], alignItems: 'center' },
  icon: {
    width: 96,
    height: 96,
    borderRadius: radius.pill,
    backgroundColor: colors.note,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
