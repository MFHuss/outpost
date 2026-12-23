import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { t, tDynamic } from '@outpost/i18n';
import { profileSetupSchema } from '@outpost/validation';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { OnboardingShell } from '@/components/onboarding-shell';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { api, errorCode, errorKey, unwrap } from '@/lib/api';
import { fieldErrors } from '@/lib/form';
import { keys } from '@/lib/queries';

/** Screen 1.5. The photo comes later (before the first paid commit). */
export default function ProfileStep() {
  const router = useRouter();
  const qc = useQueryClient();
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    const parsed = profileSetupSchema.safeParse({ displayName, username });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setError(null);
    setPending(true);
    try {
      await unwrap(api.PUT('/v1/me/profile', { body: parsed.data }));
      await qc.invalidateQueries({ queryKey: keys.me });
      router.replace('/onboarding/area');
    } catch (e) {
      if (errorCode(e) === 'username_taken') setErrors({ username: t('errors.username.taken') });
      else if (errorCode(e) === 'username_fixed')
        setErrors({ username: t('errors.username.fixed') });
      else setError(tDynamic(errorKey(e)));
    } finally {
      setPending(false);
    }
  }

  return (
    <OnboardingShell
      step={2}
      title={t('onboarding.profile.title')}
      body={t('onboarding.profile.body')}
      footer={
        <Button
          size="lg"
          block
          label={t('onboarding.profile.submit')}
          loading={pending}
          onPress={submit}
        />
      }
    >
      <Notice tone="danger" message={error} />
      <TextField
        label={t('onboarding.profile.displayNameLabel')}
        value={displayName}
        onChangeText={setDisplayName}
        error={errors.displayName}
        autoComplete="given-name"
        textContentType="givenName"
        maxLength={40}
        autoFocus
      />
      <TextField
        label={t('onboarding.profile.usernameLabel')}
        help={t('onboarding.profile.usernameHelp')}
        value={username}
        onChangeText={(v) => setUsername(v.toLowerCase())}
        error={errors.username}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username-new"
        maxLength={24}
      />
      <Text variant="small" tone="muted">
        {t('onboarding.profile.photoLater')}
      </Text>
    </OnboardingShell>
  );
}
