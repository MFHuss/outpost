import { useQueryClient } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { confirmsDeletion, deleteAccount } from '@/lib/account-deletion';
import { useAnnounceOnIos } from '@/lib/announce';
import { errorKey } from '@/lib/api';
import { useDataExport } from '@/lib/data-export-api';
import { holdBack } from '@/lib/hold-back';
import { useMe } from '@/lib/queries';
import { space } from '@/lib/theme';

/**
 * Screen 9.8, the app's own version of the web's. What goes and what stays follows
 * ACCOUNT_DELETION_COVERAGE in apps/api/src/identity/account.ts: change them together.
 */
export default function DeleteAccount() {
  const me = useMe();
  const username = me.data?.profile?.username;

  return (
    <Screen edges={['bottom']} scrollToInput>
      <Text variant="title">{t('account.deleteTitle')}</Text>
      <Card title={t('account.goesTitle')}>
        <Text>{t('account.goes')}</Text>
        <Text>{t('account.deletePhotos')}</Text>
      </Card>
      <Card title={t('account.eventsTitle')}>
        <Text>{t('account.hosting')}</Text>
        <Text>{t('account.going')}</Text>
        <Text>{t('account.communities')}</Text>
      </Card>
      <Card title={t('account.staysTitle')}>
        <Text>{t('account.staysHistory')}</Text>
        <Text>{t('account.staysAdded')}</Text>
        <Text>{t('account.staysPayments')}</Text>
        <Text>{t('account.staysSafety')}</Text>
      </Card>
      {username ? (
        <Confirm username={username} />
      ) : me.isPending ? (
        <CardSkeletons count={1} />
      ) : (
        <ErrorState onRetry={() => void me.refetch()} />
      )}
    </Screen>
  );
}

function Confirm({ username }: { username: string }) {
  const queryClient = useQueryClient();
  const dataExport = useDataExport();
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // A second tap can land before the button has re-rendered as busy.
  const running = useRef(false);
  const problem = unknown ? t('account.deleteUnknown') : error ? tDynamic(errorKey(error)) : null;
  useAnnounceOnIos(problem);

  // No way back while it runs: leaving would look like stopping it, and a refusal or a lost
  // answer is said on this screen. The header's button and the swipe are turned off below.
  useEffect(() => {
    if (pending) return holdBack();
  }, [pending]);

  async function confirm() {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setUnknown(false);
    setError(null);
    const result = await deleteAccount(queryClient);
    running.current = false;
    // Both of these end the session, which closes this screen. The root layout has said that
    // the account is deleted; a session that ended first is said here, in a system alert.
    if (result.outcome === 'deleted') return;
    if (result.outcome === 'signedOut') {
      Alert.alert(t('account.signedOutTitle'), t('account.signedOutBody'));
      return;
    }
    setPending(false);
    if (result.outcome === 'unknown') setUnknown(true);
    else setError(result.error);
  }

  return (
    <Card title={t('account.confirmTitle')}>
      <Stack.Screen options={{ headerBackVisible: !pending, gestureEnabled: !pending }} />
      <Text>{t('account.cannotUndo')}</Text>
      {/* Hidden while copies are switched off (OQ-5), as in Settings. */}
      {dataExport.data?.available && (
        <View style={styles.copy}>
          <Text variant="small" tone="muted">
            {t('account.copyFirst')}
          </Text>
          <Button
            tone="secondary"
            label={t('yourData.title')}
            disabled={pending}
            onPress={() => router.push('/your-data')}
          />
        </View>
      )}
      <TextField
        label={t('account.typeToConfirm', { username })}
        value={typed}
        onChangeText={setTyped}
        editable={!pending}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
      />
      <Notice tone="danger" message={problem} />
      <Button
        tone="secondary"
        label={t('account.deleteConfirm')}
        loading={pending}
        disabled={!confirmsDeletion(typed, username)}
        onPress={() => void confirm()}
      />
      <Button
        tone="quiet"
        label={t('account.keep')}
        disabled={pending}
        onPress={() => router.back()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  copy: { gap: space[2] },
});
