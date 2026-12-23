import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import type { Me } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { BIO_MAX, interestsSchema, profileUpdateSchema } from '@outpost/validation';
import { Button } from '@/components/button';
import { Checkbox } from '@/components/checkbox';
import { Notice } from '@/components/notice';
import {
  InterestsPicker,
  NeighbourhoodField,
  publicInterestTags,
} from '@/components/profile-fields';
import { Screen } from '@/components/screen';
import { CardSkeletons } from '@/components/states';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { api, errorKey, unwrap } from '@/lib/api';
import { fieldErrors, firstFormError } from '@/lib/form';
import { keys, useMe, useTags } from '@/lib/queries';
import { space } from '@/lib/theme';

/** The fields as the screen shows them, so the first error read out is the topmost one. */
const SCREEN_ORDER = ['displayName', 'bio', 'pronouns', 'neighbourhood', 'tagIds'];

/** Screen 9.1. */
export default function EditProfile() {
  const me = useMe();
  if (!me.data?.profile)
    return (
      <Screen edges={['bottom']}>
        <CardSkeletons count={1} />
      </Screen>
    );
  return <EditProfileForm me={me.data} />;
}

function EditProfileForm({ me }: { me: Me }) {
  const router = useRouter();
  const qc = useQueryClient();
  const tags = useTags();
  const p = me.profile!;
  const [displayName, setDisplayName] = useState(p.displayName);
  const [bio, setBio] = useState(p.bio ?? '');
  const [pronouns, setPronouns] = useState(p.pronouns ?? '');
  const [neighbourhood, setNeighbourhood] = useState(p.neighbourhood ?? '');
  const [newToCity, setNewToCity] = useState(p.newToCity);
  const [interests, setInterests] = useState<string[]>(me.interestIds);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save() {
    const profile = profileUpdateSchema.safeParse({
      displayName,
      bio,
      pronouns,
      neighbourhood,
      newToCity,
    });
    const tagIds = interestsSchema.safeParse({ tagIds: interests });
    if (!profile.success || !tagIds.success) {
      const shown = {
        ...(profile.success ? {} : fieldErrors(profile.error.issues)),
        ...(tagIds.success ? {} : fieldErrors(tagIds.error.issues)),
      };
      setErrors(shown);
      const first = firstFormError(shown, SCREEN_ORDER);
      if (first) AccessibilityInfo.announceForAccessibility(first);
      return;
    }
    setErrors({});
    setError(null);
    setPending(true);
    try {
      await unwrap(api.PATCH('/v1/me/profile', { body: profile.data }));
      await unwrap(api.PUT('/v1/me/interests', { body: tagIds.data }));
      await qc.invalidateQueries({ queryKey: keys.me });
      router.back();
    } catch (e) {
      setError(tDynamic(errorKey(e)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Screen
      edges={['bottom']}
      footer={<Button size="lg" block label={t('you.save')} loading={pending} onPress={save} />}
    >
      <Notice tone="danger" message={error} />
      <TextField
        label={t('onboarding.profile.displayNameLabel')}
        value={displayName}
        onChangeText={setDisplayName}
        error={errors.displayName}
        maxLength={40}
      />
      <TextField
        label={t('you.bioLabel')}
        help={t('you.bioHelp')}
        value={bio}
        onChangeText={setBio}
        error={errors.bio}
        maxLength={BIO_MAX}
        multiline
      />
      <TextField
        label={t('you.pronounsLabel')}
        value={pronouns}
        onChangeText={setPronouns}
        error={errors.pronouns}
        maxLength={30}
        autoCapitalize="none"
      />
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
      <View style={styles.section}>
        <Text variant="subheading">{t('onboarding.interests.title')}</Text>
        {errors.tagIds ? (
          <Text variant="smallStrong" tone="danger">
            {errors.tagIds}
          </Text>
        ) : null}
        {tags.data ? (
          <InterestsPicker
            tags={publicInterestTags(tags.data)}
            selected={interests}
            onChange={setInterests}
          />
        ) : (
          <CardSkeletons count={1} />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[3] },
});
