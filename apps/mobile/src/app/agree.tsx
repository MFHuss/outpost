import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, StyleSheet, Text as RNText, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { PolicyAnswer } from '@/components/policy-answer';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { signOut } from '@/lib/auth';
import { policiesKey, waitingPolicies } from '@/lib/policies';
import { arePutOff, putOffPolicies } from '@/lib/policy-later';
import { useMe } from '@/lib/queries';
import { startAgainFrom } from '@/lib/start-again';
import { radius, colors, space } from '@/lib/theme';

/**
 * The terms and privacy notice to accept, over the screen the person was going to (ADR 0052).
 * Going back without an answer counts as "Not now".
 */
export default function Agree() {
  const router = useRouter();
  const { data: me } = useMe();
  const asks = waitingPolicies(me);
  const key = policiesKey(asks);
  const [signingOut, setSigningOut] = useState(false);

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // Agreed here, in Settings or on another device; or there was never anything to ask.
  const focused = useIsFocused();
  const loaded = !!me;
  useEffect(() => {
    if (!focused || !loaded || (key !== '' && !arePutOff(key))) return;
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [focused, loaded, key, router]);

  const asked = useRef('');
  useEffect(() => {
    asked.current = key;
  }, [key]);
  useEffect(() => () => putOffPolicies(asked.current), []);

  // A screen reader starts at the heading, once the screen has slid in.
  const title = useRef<RNText>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      const node = findNodeHandle(title.current);
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    }, 400);
    return () => clearTimeout(timer);
  }, []);

  const updated = asks.some((p) => p.acceptedVersion);
  return (
    <Screen>
      <View style={styles.head}>
        <Text ref={title} variant="title">
          {t(updated ? 'policies.updatedTitle' : 'policies.firstTitle')}
        </Text>
        <Text>{t(updated ? 'policies.updatedBody' : 'policies.firstBody')}</Text>
      </View>
      {asks.length > 0 && (
        <PolicyAnswer
          asks={asks}
          onNotNow={() => {
            putOffPolicies(key);
            leave();
          }}
        />
      )}
      <View style={styles.others}>
        <Text>{t('policies.withoutAgreeing')}</Text>
        <Button
          tone="secondary"
          label={t('policies.settingsLink')}
          onPress={() => router.push('/settings')}
        />
        <Button
          tone="secondary"
          label={t('home.signOut')}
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: space[3], paddingTop: space[4] },
  others: {
    gap: space[3],
    padding: space[5],
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
});
