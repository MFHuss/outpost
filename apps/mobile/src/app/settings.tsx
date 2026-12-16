import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { t, type MessageKey } from '@outpost/i18n';
import { Button } from '@/components/button';
import { LegalLinks } from '@/components/legal-links';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { ToggleRow } from '@/components/toggle-row';
import { signOut } from '@/lib/auth';
import {
  permissionState,
  requestAndRegister,
  unregisterThisDevice,
  type PermissionState,
} from '@/lib/push';
import { PrivacyCards } from '@/components/privacy-cards';
import { useMe, useSetEmailPref, useSettings } from '@/lib/queries';
import { colors, handRadius, shadows, space } from '@/lib/theme';

/** Keys match NOTIFICATION_KINDS in @outpost/validation and the worker's prefs, as on the web. */
const PREFS: { key: string; label: MessageKey }[] = [
  { key: 'join_requests', label: 'you.prefJoinRequests' },
  { key: 'request_results', label: 'you.prefRequestResults' },
  { key: 'event_changes', label: 'you.prefEventChanges' },
  { key: 'reminders', label: 'you.prefReminders' },
  { key: 'invites', label: 'you.prefInvites' },
  { key: 'social', label: 'you.prefSocial' },
  { key: 'community_events', label: 'you.prefCommunityEvents' },
  { key: 'after_event', label: 'you.prefAfterEvent' },
];

/** Screens 9.2 privacy, 9.3 notifications, 9.7 blocked and muted, 9.8 account. Account deletion arrives with the retention work. */
export default function Settings() {
  const qc = useQueryClient();
  const me = useMe();
  const settings = useSettings();
  const setPref = useSetEmailPref();
  const [push, setPush] = useState<PermissionState | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [pushFailed, setPushFailed] = useState(false);

  // Re-check when coming back from the phone's settings app.
  useFocusEffect(
    useCallback(() => {
      void permissionState()
        .then(setPush)
        .catch(() => setPush(null));
    }, []),
  );

  return (
    <Screen edges={['bottom']}>
      <PrivacyCards />

      <View style={styles.card}>
        <Text variant="heading">{t('you.notificationsTitle')}</Text>
        <Text variant="small" tone="muted">
          {t('you.notificationsBody')}
        </Text>
        {settings.isPending ? (
          <CardSkeletons count={1} />
        ) : settings.isError ? (
          <ErrorState onRetry={() => void settings.refetch()} />
        ) : (
          <View>
            {PREFS.map(({ key, label }) => (
              <ToggleRow
                key={key}
                label={t(label)}
                value={settings.data.notificationPrefs[key] !== false}
                onChange={(on) => setPref.mutate({ key, on })}
              />
            ))}
          </View>
        )}
      </View>

      {push && (
        <View style={styles.card}>
          <Text variant="heading">{t('you.pushTitle')}</Text>
          <Text tone="muted">{push === 'granted' ? t('you.pushOn') : t('you.pushOff')}</Text>
          {push === 'undetermined' ? (
            <Button
              tone="secondary"
              label={t('you.pushTurnOn')}
              onPress={async () => {
                await requestAndRegister();
                setPush(await permissionState());
              }}
            />
          ) : (
            <Button
              tone="secondary"
              label={t('you.pushOpenSettings')}
              onPress={() => void Linking.openSettings()}
            />
          )}
        </View>
      )}

      <View style={styles.card}>
        <Text variant="heading">{t('you.account')}</Text>
        <Text>
          <Text variant="small" tone="muted">
            {t('you.email')}:{' '}
          </Text>
          {me.data?.email}
        </Text>
        {pushFailed && (
          <Text variant="small" tone="danger" accessibilityRole="alert">
            {t('you.signOutPushFailed')}
          </Text>
        )}
        <Button
          tone="secondary"
          label={pushFailed ? t('common.retry') : t('home.signOut')}
          loading={signingOut}
          onPress={async () => {
            setSigningOut(true);
            // Offer a retry while the session still exists. A refusal (a suspended
            // account) is not a failure to retry: carry on.
            if ((await unregisterThisDevice()) === 'failed') {
              setPushFailed(true);
              setSigningOut(false);
              return;
            }
            await signOut(qc, { skipPush: true });
          }}
        />
        {pushFailed && (
          <Button
            tone="quiet"
            label={t('you.signOutAnyway')}
            disabled={signingOut}
            onPress={async () => {
              setSigningOut(true);
              await signOut(qc, { skipPush: true });
            }}
          />
        )}
      </View>

      <View style={styles.card}>
        <Text variant="heading">{t('legal.label')}</Text>
        <LegalLinks />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space[3],
    padding: space[5],
    ...handRadius,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
});
