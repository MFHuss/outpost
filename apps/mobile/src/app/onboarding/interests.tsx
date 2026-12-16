import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { interestsSchema } from '@outpost/validation';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { OnboardingShell } from '@/components/onboarding-shell';
import { InterestsPicker, publicInterestTags } from '@/components/profile-fields';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { api, unwrap } from '@/lib/api';
import { RequestTimeoutError } from '@/lib/fetch-timeout';
import { fieldErrors } from '@/lib/form';
import { keys, useTags } from '@/lib/queries';
import { space } from '@/lib/theme';

/** Screen 1.7. Identity interests are separate, private and optional (1.8, M4). */
export default function InterestsStep() {
  const router = useRouter();
  const qc = useQueryClient();
  const tags = useTags();
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const next = () => router.replace('/onboarding/notifications');

  async function submit() {
    const parsed = interestsSchema.safeParse({ tagIds: selected });
    if (!parsed.success) {
      setError(Object.values(fieldErrors(parsed.error.issues))[0] ?? t('errors.generic'));
      return;
    }
    setPending(true);
    try {
      await unwrap(api.PUT('/v1/me/interests', { body: parsed.data }));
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
      step={4}
      title={t('onboarding.interests.title')}
      body={t('onboarding.interests.body')}
      footer={
        <View style={styles.footer}>
          <Button
            size="lg"
            block
            label={t('onboarding.interests.submit')}
            loading={pending}
            disabled={selected.length === 0}
            onPress={submit}
          />
          {/* Off while saving: a late answer would move the person on from wherever they went. */}
          <Button
            tone="quiet"
            label={t('onboarding.interests.skip')}
            disabled={pending}
            onPress={next}
          />
        </View>
      }
    >
      <Notice tone="danger" message={error} />
      {tags.isPending ? (
        <CardSkeletons count={2} />
      ) : tags.isError ? (
        <ErrorState onRetry={() => tags.refetch()} />
      ) : (
        <InterestsPicker
          tags={publicInterestTags(tags.data)}
          selected={selected}
          onChange={setSelected}
        />
      )}
      {selected.length === 0 && (
        <Text variant="small" tone="muted">
          {t('onboarding.interests.none')}
        </Text>
      )}
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space[2], alignItems: 'center' },
});
