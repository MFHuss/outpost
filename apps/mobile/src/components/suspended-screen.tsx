import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { startAgainFrom } from '@/lib/start-again';
import { signOut } from '@/lib/auth';
import { config } from '@/lib/config';
import { space } from '@/lib/theme';
import { Button } from './button';
import { Text } from './text';

/**
 * Shown instead of the app when the API answers 403 account_suspended (mobile
 * review MOB-2, decision OQ-14). It gives no reason for the suspension. The
 * appeal address comes from EXPO_PUBLIC_SUPPORT_EMAIL and is left out while empty.
 */
export function SuspendedScreen() {
  const [signingOut, setSigningOut] = useState(false);
  const email = config.supportEmail;

  return (
    <View style={styles.wrap}>
      <Text variant="title">{t('suspended.title')}</Text>
      <Text>{t('suspended.body')}</Text>
      <Button
        tone="secondary"
        label={t('suspended.guidelines')}
        onPress={() => void WebBrowser.openBrowserAsync(`${config.webUrl}/help/guidelines`)}
      />
      {email !== '' && (
        <Text
          accessibilityRole="link"
          tone="accent"
          onPress={() => void Linking.openURL(`mailto:${email}`)}
        >
          {t('suspended.appeal', { email })}
        </Text>
      )}
      <Button
        label={t('suspended.signOut')}
        loading={signingOut}
        onPress={async () => {
          setSigningOut(true);
          try {
            await signOut();
            startAgainFrom('/welcome');
          } finally {
            setSigningOut(false);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'center', gap: space[4], padding: space[5] },
});
