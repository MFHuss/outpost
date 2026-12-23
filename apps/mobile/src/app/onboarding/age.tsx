import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Checkbox } from '@/components/checkbox';
import { LegalLinks } from '@/components/legal-links';
import { Notice } from '@/components/notice';
import { OnboardingShell } from '@/components/onboarding-shell';
import { PolicyLinks } from '@/components/policy-links';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { useAnnounceOnIos } from '@/lib/announce';
import { api, errorCode, errorKey, unwrap } from '@/lib/api';
import { revokeRefreshToken, sessionRevocation } from '@/lib/auth';
import { parseDob } from '@/lib/date-of-birth';
import { acceptBody, policiesKey, statementKey, waitingPolicies } from '@/lib/policies';
import { keys, useMe } from '@/lib/queries';
import { clearSession } from '@/lib/session';
import { space } from '@/lib/theme';

/** Screen 1.4. The API applies the 18+ rule (ADR 0011); under 18 removes the account. */
export default function AgeStep() {
  const router = useRouter();
  const qc = useQueryClient();
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const monthRef = useRef<TextInput>(null);
  const dayRef = useRef<TextInput>(null);
  // The terms and privacy notice, once published (ADR 0052). The tick is for the versions on
  // screen: a newer one arriving clears it.
  const asks = waitingPolicies(useMe().data);
  const asksKey = policiesKey(asks);
  const [tickedFor, setTickedFor] = useState('');
  const [tickError, setTickError] = useState(false);
  const ticked = tickedFor === asksKey;

  async function submit() {
    const dob = parseDob({ year, month, day });
    if (!dob.ok) {
      setFieldError(tDynamic(dob.error));
      return;
    }
    setFieldError(null);
    setError(null);
    setTickError(!ticked);
    if (!ticked) return;
    setPending(true);
    try {
      const result = await unwrap(
        api.POST('/v1/onboarding/date-of-birth', {
          body: {
            dateOfBirth: dob.value,
            ...(asks.length > 0 && { acceptedPolicies: acceptBody(asks) }),
          },
        }),
      );
      if (result.status === 'not_yet') {
        // The account is gone; leave for the public screen first. Take the refresh token,
        // drop the session at once, then end the token at Cognito (MOB-6, WEB-3), so a
        // slow or hanging network can't keep the session on this phone.
        router.replace('/not-yet');
        const revoke = sessionRevocation();
        await clearSession();
        qc.clear();
        if (revoke) await revokeRefreshToken(revoke);
        return;
      }
      await qc.invalidateQueries({ queryKey: keys.me });
      router.replace('/onboarding/profile');
    } catch (e) {
      if (errorCode(e) === 'already_onboarded') {
        await qc.invalidateQueries({ queryKey: keys.me });
        router.replace('/');
        return;
      }
      if (errorCode(e) === 'policy_changed') {
        // Published since this screen opened, and the date was not stored: show it and ask.
        await qc.invalidateQueries({ queryKey: keys.me });
        setError(t('errors.api.policy_changed'));
        return;
      }
      setError(tDynamic(errorKey(e)));
    } finally {
      setPending(false);
    }
  }

  useAnnounceOnIos(fieldError ?? (tickError ? t('policies.required') : null));

  return (
    <OnboardingShell
      step={1}
      title={t('onboarding.age.title')}
      body={t('onboarding.age.body')}
      footer={
        <Button
          size="lg"
          block
          label={t('onboarding.age.submit')}
          loading={pending}
          onPress={submit}
        />
      }
    >
      <Notice tone="danger" message={error} />
      <View accessibilityRole="none" style={styles.group}>
        <Text variant="smallStrong">{t('onboarding.age.label')}</Text>
        <View style={styles.row}>
          <View style={styles.year}>
            <TextField
              label={t('onboarding.age.year')}
              value={year}
              onChangeText={(v) => {
                setYear(v.replace(/\D/g, ''));
                if (v.length === 4) monthRef.current?.focus();
              }}
              keyboardType="number-pad"
              maxLength={4}
              placeholder="1990"
              autoComplete="birthdate-year"
              autoFocus
            />
          </View>
          <View style={styles.part}>
            <TextField
              ref={monthRef}
              label={t('onboarding.age.month')}
              value={month}
              onChangeText={(v) => {
                setMonth(v.replace(/\D/g, ''));
                if (v.length === 2) dayRef.current?.focus();
              }}
              keyboardType="number-pad"
              maxLength={2}
              placeholder="MM"
              autoComplete="birthdate-month"
            />
          </View>
          <View style={styles.part}>
            <TextField
              ref={dayRef}
              label={t('onboarding.age.day')}
              value={day}
              onChangeText={(v) => setDay(v.replace(/\D/g, ''))}
              keyboardType="number-pad"
              maxLength={2}
              placeholder="DD"
              autoComplete="birthdate-day"
              returnKeyType="done"
              onSubmitEditing={submit}
            />
          </View>
        </View>
        {fieldError ? (
          <Text variant="smallStrong" tone="danger" accessibilityLiveRegion="polite">
            {fieldError}
          </Text>
        ) : null}
      </View>
      {asks.length > 0 && (
        <View style={styles.group}>
          <PolicyLinks asks={asks} />
          <Checkbox
            label={t(statementKey(asks))}
            checked={ticked}
            onChange={(on) => {
              setTickedFor(on ? asksKey : '');
              setTickError(false);
            }}
          />
          {tickError ? (
            <Text variant="smallStrong" tone="danger" accessibilityLiveRegion="polite">
              {t('policies.required')}
            </Text>
          ) : null}
        </View>
      )}
      <LegalLinks />
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[3] },
  row: { flexDirection: 'row', gap: space[3] },
  year: { flex: 1.4 },
  part: { flex: 1 },
});
