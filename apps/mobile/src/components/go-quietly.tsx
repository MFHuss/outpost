import { useState } from 'react';
import { View } from 'react-native';
import { t } from '@outpost/i18n';
import { useSocialAction } from '@/lib/queries';
import { goQuietlyOn, loudVisibility } from '@/lib/social';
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
  // The save also refetches the event (refreshSocial), and stays pending until then.
  const save = useSocialAction(setAttendanceVisibility);
  const quiet = goQuietlyOn(visibility, save.isPending ? save.variables : undefined);
  // Going quiet refetches the event as 'quiet', so the value from before is kept here.
  const [before, setBefore] = useState(() => loudVisibility(visibility));
  const loud = loudVisibility(visibility, before);
  if (loud !== before) setBefore(loud);
  return (
    <View style={{ gap: space[1] }}>
      <ToggleRow
        label={t('event.goQuietly')}
        value={quiet}
        disabled={save.isPending}
        onChange={(on) => save.mutate({ eventId, visibility: on ? 'quiet' : loud })}
      />
      <Text variant="small" tone="muted">
        {t('event.goQuietlyHelp')}
      </Text>
      <ErrorNotice error={save.error} />
    </View>
  );
}
