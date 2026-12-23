import { useRouter } from 'expo-router';
import { useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { ageWaitlistSchema } from '@outpost/validation';
import { Button } from '@/components/button';
import { Checkbox } from '@/components/checkbox';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { api, unwrap } from '@/lib/api';
import { fieldErrors, firstFormError } from '@/lib/form';
import { space } from '@/lib/theme';

/**
 * Screen 1.4, under-18 branch. The API has already removed the account and the
 * app has dropped the session, so this screen and its waitlist call are public.
 */
export default function NotYet() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  async function submit() {
    const parsed = ageWaitlistSchema.safeParse({ email: email.trim(), consent });
    if (!parsed.success) {
      const shown = fieldErrors(parsed.error.issues);
      setErrors(shown);
      const first = firstFormError(shown, ['email', 'consent']);
      if (first) AccessibilityInfo.announceForAccessibility(first);
      return;
    }
    setErrors({});
    setPending(true);
    try {
      await unwrap(api.POST('/v1/onboarding/age-waitlist', { body: parsed.data }));
      setDone(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <Screen>
      <View style={styles.head}>
        <Text variant="title">{t('onboarding.notYet.title')}</Text>
        <Text tone="muted">{t('onboarding.notYet.body')}</Text>
      </View>
      {done ? (
        <Notice tone="success" message={t('onboarding.notYet.waitlistDone')} />
      ) : (
        <View style={styles.form}>
          <Notice tone="danger" message={failed ? t('errors.generic') : null} />
          <TextField
            label={t('onboarding.notYet.waitlistLabel')}
            value={email}
            onChangeText={setEmail}
            error={errors.email}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
          />
          <Checkbox
            label={t('onboarding.notYet.waitlistConsent')}
            checked={consent}
            onChange={setConsent}
          />
          {errors.consent ? (
            <Text variant="smallStrong" tone="danger">
              {errors.consent}
            </Text>
          ) : null}
          <Button
            label={t('onboarding.notYet.waitlistSubmit')}
            loading={pending}
            onPress={submit}
          />
        </View>
      )}
      <Button
        tone="quiet"
        label={t('onboarding.notYet.back')}
        onPress={() => router.replace('/welcome')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: space[3], paddingTop: space[6] },
  form: { gap: space[4] },
});
