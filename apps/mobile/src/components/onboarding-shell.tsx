import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { space } from '@/lib/theme';
import { Screen } from './screen';
import { Text } from './text';

export const ONBOARDING_STEPS = 4;

export function OnboardingShell({
  step,
  title,
  body,
  children,
  footer,
}: {
  step?: number;
  title: string;
  body?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Screen footer={footer}>
      <View style={styles.head}>
        {step !== undefined && (
          <Text variant="smallStrong" tone="accent">
            {t('onboarding.step', { current: step, total: ONBOARDING_STEPS })}
          </Text>
        )}
        <Text variant="title">{title}</Text>
        {body ? <Text tone="muted">{body}</Text> : null}
      </View>
      {children}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: space[3], paddingTop: space[4] },
});
