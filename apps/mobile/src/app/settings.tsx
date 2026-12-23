import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import { t, type MessageKey } from '@outpost/i18n';
import { Button } from '@/components/button';
import { LegalLinks } from '@/components/legal-links';
import { PolicyRecord } from '@/components/policy-record';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { ToggleRow } from '@/components/toggle-row';
import { startAgainFrom } from '@/lib/start-again';
import { sessionRevocation, signOut, signOutWithPushCheck } from '@/lib/auth';
import { useDataExport } from '@/lib/data-export-api';
import type { Revocation } from '@/lib/oidc';
import {
  isRegistered,
  permissionState,
  registerIfNotYet,
  requestAndRegister,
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

/** Screens 9.2 privacy, 9.3 notifications, 9.7 blocked and muted, 9.8 account (deletion is its own screen). */
export default function Settings() {
  const me = useMe();
  const settings = useSettings();
  const dataExport = useDataExport();
  const setPref = useSetEmailPref();
  const [push, setPush] = useState<PermissionState | null>(null);
  const [registered, setRegistered] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [pushFailed, setPushFailed] = useState(false);
  const revoke = useRef<Revocation | null>(null);

  // "On" means the API has this phone's token, not only that the phone allows it.
  const recheck = useCallback(async () => {
    try {
      const state = await permissionState();
      if (state === 'granted') await registerIfNotYet().catch(() => {});
      setPush(state);
      setRegistered(await isRegistered());
    } catch {
      setPush(null);
    }
  }, []);
  // On opening this screen, and when coming back from the phone's settings app
  // (an app-foreground event, not a navigation focus).
  useFocusEffect(
    useCallback(() => {
      void recheck();
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') void recheck();
      });
      return () => sub.remove();
    }, [recheck]),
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
          <Text tone="muted">
            {push !== 'granted'
              ? t('you.pushOff')
              : registered
                ? t('you.pushOn')
                : t('you.pushNotSetUp')}
          </Text>
          {push === 'undetermined' ? (
            <Button
              tone="secondary"
              label={t('you.pushTurnOn')}
              onPress={async () => {
                await requestAndRegister();
                await recheck();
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
        <Text variant="heading">{t('recap.yourPhotos')}</Text>
        <Text variant="small" tone="muted">
          {t('recap.yourPhotosSettingsHelp')}
        </Text>
        <Button
          tone="secondary"
          label={t('recap.yourPhotos')}
          onPress={() => router.push('/my-photos')}
        />
      </View>

      <View style={styles.card}>
        <Text variant="heading">{t('you.account')}</Text>
        <Text>
          <Text variant="small" tone="muted">
            {t('you.email')}:{' '}
          </Text>
          {me.data?.email}
        </Text>
        {/* Screen 9.10. Hidden while copies are switched off (OQ-5), so it promises nothing. */}
        {dataExport.data?.available && (
          <View style={styles.linkRow}>
            <Text variant="small" tone="muted">
              {t('yourData.linkHelp')}
            </Text>
            <Button
              tone="secondary"
              label={t('yourData.title')}
              onPress={() => router.push('/your-data')}
            />
          </View>
        )}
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
            // Captured before the unregister: a 401 there clears the session.
            revoke.current ??= sessionRevocation();
            if ((await signOutWithPushCheck(revoke.current)) === 'pushFailed') {
              setPushFailed(true);
              setSigningOut(false);
            } else startAgainFrom('/welcome');
          }}
        />
        {pushFailed && (
          <Button
            tone="quiet"
            label={t('you.signOutAnyway')}
            disabled={signingOut}
            onPress={async () => {
              setSigningOut(true);
              await signOut({ skipPush: true, revoke: revoke.current ?? sessionRevocation() });
              startAgainFrom('/welcome');
            }}
          />
        )}
        <View style={styles.linkRow}>
          <Text variant="small" tone="muted">
            {t('account.deleteHelp')}
          </Text>
          <Button
            tone="secondary"
            label={t('account.deleteButton')}
            disabled={signingOut}
            onPress={() => router.push('/delete-account')}
          />
        </View>
      </View>

      <View style={styles.card}>
        <Text variant="heading">{t('legal.label')}</Text>
        <LegalLinks />
        <PolicyRecord />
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
  linkRow: { gap: space[2] },
});
