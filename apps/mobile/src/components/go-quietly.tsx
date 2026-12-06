import { useState } from 'react';
import { View } from 'react-native';
import { t } from '@outpost/i18n';
import { useSocialAction } from '@/lib/queries';
import { setAttendanceVisibility } from '@/lib/social-api';
import { space } from '@/lib/theme';
import { ErrorNotice } from './notice';
import { Text } from './text';
import { ToggleRow } from './toggle-row';

/** "Go quietly" on one event: counted, never named (social-model.md, privacy defaults). */
export function GoQuietly({
  eventId,
  visibility,
}: {
  eventId: string;
  visibility: 'friends' | 'quiet' | 'public';
}) {
  const [quiet, setQuiet] = useState(visibility === 'quiet');
  const save = useSocialAction(setAttendanceVisibility);
  return (
    <View style={{ gap: space[1] }}>
      <ToggleRow
        label={t('event.goQuietly')}
        value={quiet}
        disabled={save.isPending}
        onChange={(on) => {
          setQuiet(on);
          save.mutate(
            { eventId, visibility: on ? 'quiet' : 'friends' },
            { onError: () => setQuiet(!on) },
          );
        }}
      />
      <Text variant="small" tone="muted">
        {t('event.goQuietlyHelp')}
      </Text>
      <ErrorNotice error={save.error} />
    </View>
  );
}
