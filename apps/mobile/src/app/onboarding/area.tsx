import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { profileUpdateSchema } from '@outpost/validation';
import { Button } from '@/components/button';
import { Checkbox } from '@/components/checkbox';
import { Notice } from '@/components/notice';
import { OnboardingShell } from '@/components/onboarding-shell';
import { NeighbourhoodField } from '@/components/profile-fields';
import { api, unwrap } from '@/lib/api';
import { RequestTimeoutError } from '@/lib/fetch-timeout';
import { fieldErrors } from '@/lib/form';
import { keys } from '@/lib/queries';
import { space } from '@/lib/theme';

/** Screen 1.6. No location permission needed: a name from the list is enough. */
export default function AreaStep() {
  const router = useRouter();
  const qc = useQueryClient();
  const [neighbourhood, setNeighbourhood] = useState('');
  const [newToCity, setNewToCity] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const next = () => router.replace('/onboarding/interests');

  async function submit() {
    const parsed = profileUpdateSchema.safeParse({ neighbourhood, newToCity });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setPending(true);
    try {
      await unwrap(api.PATCH('/v1/me/profile', { body: parsed.data }));
      await qc.invalidateQueries({ queryKey: keys.me });
      next();
    } catch (e) {
      setError(t(e instanceof RequestTimeoutError ? 'errors.timeout' : 'errors.generic'));
    } finally {
      setPending(false);
    }
  }

  return (
    <OnboardingShell
      step={3}
      title={t('onboarding.area.title')}
      body={t('onboarding.area.body')}
      footer={
        <View style={styles.footer}>
          <Button
            size="lg"
            block
            label={t('onboarding.area.submit')}
            loading={pending}
            onPress={submit}
          />
          {/* Off while saving: a late answer would move the person on from wherever they went. */}
          <Button
            tone="quiet"
            label={t('onboarding.area.skip')}
            disabled={pending}
            onPress={next}
          />
        </View>
      }
    >
      <Notice tone="danger" message={error} />
      <NeighbourhoodField
        value={neighbourhood}
        onChange={setNeighbourhood}
        error={errors.neighbourhood}
      />
      <Checkbox
        label={t('onboarding.area.newToCity')}
        help={t('onboarding.area.newToCityHelp')}
        checked={newToCity}
        onChange={setNewToCity}
      />
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space[2], alignItems: 'center' },
});
