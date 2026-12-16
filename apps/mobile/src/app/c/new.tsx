import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import {
  COMMUNITY_DESCRIPTION_MAX,
  COMMUNITY_NAME_MAX,
  communityInputSchema,
  type CommunityInput,
} from '@outpost/validation';
import { Button } from '@/components/button';
import { ToggleTag } from '@/components/chip';
import { ErrorNotice } from '@/components/notice';
import { OptionRow } from '@/components/option-row';
import { NeighbourhoodField } from '@/components/profile-fields';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { api, unwrap } from '@/lib/api';
import { fieldErrors, firstFormError } from '@/lib/form';
import { refreshSocial, useTags } from '@/lib/queries';
import { toggleIn } from '@/lib/social';
import { space } from '@/lib/theme';

const TAGS_MAX = 6;
/** The fields of this screen, top to bottom, for choosing which error to show first. */
const SCREEN_ORDER = ['name', 'description', 'neighbourhood', 'tagIds'];
const FOCUS = ['culture_heritage', 'faith', 'language', 'identity', 'life_stage', 'practice'];

/**
 * Screen 6.3. Without a cover photo: the app has no photo upload yet, so a
 * cover is added later on the web (the community's settings, 6.4, are web only).
 */
export default function NewCommunity() {
  const router = useRouter();
  const qc = useQueryClient();
  const tags = useTags();
  const [v, setV] = useState({
    name: '',
    description: '',
    neighbourhood: '',
    chatLink: '',
    joinPolicy: 'open' as CommunityInput['joinPolicy'],
    memberListVisibility: 'members' as CommunityInput['memberListVisibility'],
  });
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  // The first failed check, shown by the pinned button because its field may be scrolled out of
  // sight. Cleared on the next edit.
  const [problemState, setProblem] = useState<{
    message: string;
    at: [typeof v, string[]];
  } | null>(null);
  const problem =
    problemState && problemState.at[0] === v && problemState.at[1] === tagIds
      ? problemState.message
      : null;
  const set = <K extends keyof typeof v>(k: K, value: (typeof v)[K]) =>
    setV((prev) => ({ ...prev, [k]: value }));

  const options = (tags.data ?? []).filter(
    (tg) => (tg.category === 'activity' && tg.parentSlug) || FOCUS.includes(tg.category),
  );

  async function submit() {
    const parsed = communityInputSchema.safeParse({ ...v, tagIds });
    if (!parsed.success) {
      const shown = fieldErrors(parsed.error.issues);
      setErrors(shown);
      const first = firstFormError(shown, SCREEN_ORDER);
      setProblem(first ? { message: first, at: [v, tagIds] } : null);
      if (first) AccessibilityInfo.announceForAccessibility(first);
      return;
    }
    setProblem(null);
    setErrors({});
    setFailure(null);
    setPending(true);
    try {
      const created = await unwrap(api.POST('/v1/communities', { body: parsed.data }));
      await refreshSocial(qc);
      router.replace(`/c/${encodeURIComponent(created.slug)}` as never);
    } catch (e) {
      setFailure(e);
    } finally {
      setPending(false);
    }
  }

  return (
    <Screen
      edges={['bottom']}
      footer={
        <View style={styles.gap}>
          {/* Read out by announceForAccessibility in submit(), so it is not a live region too. */}
          {problem ? (
            <Text variant="smallStrong" tone="danger">
              {problem}
            </Text>
          ) : null}
          <Button
            size="lg"
            block
            label={t('community.create')}
            loading={pending}
            disabled={!v.name.trim()}
            onPress={submit}
          />
        </View>
      }
    >
      <ErrorNotice error={failure} />
      <TextField
        label={t('community.nameLabel')}
        placeholder={t('community.namePlaceholder')}
        value={v.name}
        onChangeText={(x) => set('name', x)}
        maxLength={COMMUNITY_NAME_MAX}
        error={errors.name}
      />
      <TextField
        label={t('community.descriptionLabel')}
        help={t('community.descriptionHelp')}
        value={v.description}
        onChangeText={(x) => set('description', x)}
        maxLength={COMMUNITY_DESCRIPTION_MAX}
        multiline
        error={errors.description}
      />
      <NeighbourhoodField
        label={t('community.neighbourhoodLabel')}
        value={v.neighbourhood}
        onChange={(x) => set('neighbourhood', x)}
        error={errors.neighbourhood}
      />

      <View style={styles.gap}>
        <Text variant="smallStrong">{t('community.tagsLabel')}</Text>
        <View style={styles.wrap}>
          {options.map((tg) => {
            const on = tagIds.includes(tg.id);
            return (
              <ToggleTag
                key={tg.id}
                label={tg.label}
                selected={on}
                onPress={() => {
                  if (!on && tagIds.length >= TAGS_MAX) return;
                  setTagIds((ids) => toggleIn(ids, tg.id));
                }}
              />
            );
          })}
        </View>
        {errors.tagIds ? (
          <Text variant="smallStrong" tone="danger">
            {errors.tagIds}
          </Text>
        ) : null}
      </View>

      <View style={styles.gap} accessibilityRole="radiogroup">
        <Text variant="smallStrong">{t('community.joinLabel')}</Text>
        <OptionRow
          label={t('community.joinOpen')}
          help={t('community.joinOpenHelp')}
          selected={v.joinPolicy === 'open'}
          onPress={() => set('joinPolicy', 'open')}
        />
        <OptionRow
          label={t('community.joinRequest')}
          help={t('community.joinRequestHelp')}
          selected={v.joinPolicy === 'request'}
          onPress={() => set('joinPolicy', 'request')}
        />
      </View>

      <View style={styles.gap} accessibilityRole="radiogroup">
        <Text variant="smallStrong">{t('community.listLabel')}</Text>
        <OptionRow
          label={t('community.listPublic')}
          selected={v.memberListVisibility === 'public'}
          onPress={() => set('memberListVisibility', 'public')}
        />
        <OptionRow
          label={t('community.listMembers')}
          selected={v.memberListVisibility === 'members'}
          onPress={() => set('memberListVisibility', 'members')}
        />
        <OptionRow
          label={t('community.listHidden')}
          help={t('community.listHiddenHelp')}
          selected={v.memberListVisibility === 'hidden'}
          onPress={() => set('memberListVisibility', 'hidden')}
        />
      </View>

      <TextField
        label={t('community.chatLabel')}
        help={t('community.chatHelp')}
        value={v.chatLink}
        onChangeText={(x) => set('chatLink', x.trim())}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={300}
        error={errors.chatLink}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space[2] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
