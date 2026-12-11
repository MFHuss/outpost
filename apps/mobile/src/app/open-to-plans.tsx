import { useState } from 'react';
import { View } from 'react-native';
import { t, type MessageKey } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ErrorNotice, Notice } from '@/components/notice';
import { OptionRow } from '@/components/option-row';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { useMe, usePerson, useSocialAction } from '@/lib/queries';
import { clearOpenToPlans, setOpenToPlans } from '@/lib/social-api';
import { UNTIL_CHOICES, untilFor, type UntilChoice } from '@/lib/social';
import { space } from '@/lib/theme';

const TEXT_MAX = 120;
const WHEN: Intl.DateTimeFormatOptions = {
  weekday: 'long',
  hour: 'numeric',
  minute: '2-digit',
};

/** Screen 2.2: "Free Saturday, down for food or climbing", and when it ends. Friends only. */
export default function OpenToPlans() {
  const me = useMe();
  // The self view of the profile carries the current status.
  const self = usePerson(me.data?.profile?.username ?? '');
  const [edited, setText] = useState<string | null>(null);
  const [choice, setChoice] = useState<UntilChoice>('weekend');
  const [saved, setSaved] = useState(false);
  const save = useSocialAction(setOpenToPlans);
  const clear = useSocialAction(() => clearOpenToPlans());

  if (me.isPending || (me.data?.profile && self.isPending)) {
    return (
      <Screen edges={['bottom']}>
        <CardSkeletons count={1} />
      </Screen>
    );
  }
  if (self.isError) {
    return (
      <Screen edges={['bottom']}>
        <ErrorState onRetry={() => void self.refetch()} />
      </Screen>
    );
  }
  const current = self.data?.openToPlans ?? null;
  // Starts from what friends see now, as the web form does.
  const text = edited ?? current?.text ?? '';

  return (
    <Screen edges={['bottom']}>
      <Text variant="title">{t('openToPlans.title')}</Text>
      <Text tone="muted">{t('openToPlans.body')}</Text>

      {current && (
        <Card tone="warm">
          <Text variant="bodyStrong">{t('openToPlans.yours', { text: current.text })}</Text>
          <Text variant="small">
            {t('openToPlans.showingUntil', {
              when: formatInZone(current.until, 'America/Edmonton', WHEN),
            })}
          </Text>
          <ErrorNotice error={clear.error} />
          <Button
            tone="secondary"
            label={t('openToPlans.clear')}
            loading={clear.isPending}
            onPress={() => {
              setSaved(false);
              clear.mutate();
            }}
          />
        </Card>
      )}

      <Card>
        {saved && <Notice tone="success" message={t('you.saved')} />}
        <ErrorNotice error={save.error} />
        <TextField
          label={t('openToPlans.label')}
          help={t('openToPlans.placeholder')}
          value={text}
          onChangeText={setText}
          maxLength={TEXT_MAX}
        />
        <View style={{ gap: space[1] }} accessibilityRole="radiogroup">
          <Text variant="smallStrong">{t('openToPlans.until')}</Text>
          {UNTIL_CHOICES.map((c) => (
            <OptionRow
              key={c}
              label={t(`openToPlans.${c}` as MessageKey)}
              selected={choice === c}
              onPress={() => setChoice(c)}
            />
          ))}
        </View>
        <Button
          label={t('openToPlans.save')}
          loading={save.isPending}
          disabled={!text.trim()}
          onPress={() =>
            // Worked out now, so a screen left open doesn't send a past time.
            save.mutate(
              { text: text.trim(), until: untilFor(choice) },
              { onSuccess: () => setSaved(true) },
            )
          }
        />
      </Card>
    </Screen>
  );
}
