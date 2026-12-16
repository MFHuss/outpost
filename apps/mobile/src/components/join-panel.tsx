import { useRouter } from 'expo-router';
import { CalendarPlus, CheckCircle } from 'phosphor-react-native';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { joinEventSchema } from '@outpost/validation';
import { errorCode, errorKey } from '@/lib/api';
import { setPendingPath } from '@/lib/auth';
import { addToCalendar } from '@/lib/calendar';
import type { JoinPanelState } from '@/lib/event-state';
import { useParticipation } from '@/lib/queries';
import { colors, handRadius, space } from '@/lib/theme';
import { Button } from './button';
import { Notice } from './notice';
import { useTearOff } from './spots-bar';
import { Text } from './text';
import { TextField } from './text-field';

type Detail = Schemas['EventDetailDto'];

/** The one primary action on the event page, in whatever state the person is in (4.1, 4.4, 4.5). */
export function JoinPanel({
  event,
  state,
  invite,
  shareUrl,
}: {
  event: Detail;
  state: JoinPanelState;
  invite?: string;
  shareUrl: string;
}) {
  const router = useRouter();
  const { join, leave } = useParticipation(event.id, event.slug);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [calendarSaved, setCalendarSaved] = useState(false);
  const { setTearing } = useTearOff();
  const returnPath = `/e/${event.slug}${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`;

  // The Count me in moment: while the join is on its way, the next tab tears off the
  // flyer (spots-bar.tsx). If the join fails, the tab comes back.
  useEffect(() => setTearing(join.isPending), [join.isPending, setTearing]);

  async function submit() {
    const parsed = joinEventSchema.safeParse({ note: note.trim() || undefined, invite });
    if (!parsed.success) {
      setError(tDynamic(parsed.error.issues[0]?.message ?? 'errors.generic'));
      return;
    }
    setError(null);
    // A light tap as the tab tears. Not every phone has haptics; that's fine.
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    join.mutate(parsed.data, {
      onError: (e) => {
        // Signed in but not through onboarding yet: finish it, then come back here.
        if (errorCode(e) === 'onboarding_required') {
          setPendingPath(returnPath);
          router.replace('/');
          return;
        }
        setError(tDynamic(errorKey(e)));
      },
    });
  }

  function leaveNow() {
    leave.mutate(undefined, {
      onSuccess: () => setConfirmLeave(false),
      onError: (e) => setError(tDynamic(errorKey(e))),
    });
  }

  const leaveBlock = (label: string) =>
    confirmLeave ? (
      <View style={styles.confirm} accessibilityLabel={label}>
        <Text variant="small">{t('event.leaveConfirm')}</Text>
        <Notice tone="danger" message={error} />
        <View style={styles.row}>
          <Button
            tone="secondary"
            label={t('event.leaveYes')}
            loading={leave.isPending}
            onPress={leaveNow}
          />
          <Button tone="quiet" label={t('event.keep')} onPress={() => setConfirmLeave(false)} />
        </View>
      </View>
    ) : (
      <Button tone="quiet" label={label} onPress={() => setConfirmLeave(true)} />
    );

  switch (state.kind) {
    case 'none':
      return null;
    case 'hosting':
      return (
        <View style={styles.block}>
          <Text variant="heading" tone="accent">
            {t('event.youreHosting')}
          </Text>
          <Button
            tone="secondary"
            label={t('event.manage')}
            onPress={() =>
              router.push({ pathname: '/e/[slug]/manage', params: { slug: event.slug } })
            }
          />
        </View>
      );
    case 'signInToJoin':
      return (
        <Button
          size="lg"
          block
          label={t('event.signInToJoin')}
          onPress={() => {
            setPendingPath(returnPath);
            router.push('/sign-in');
          }}
        />
      );
    case 'going':
      return (
        <View style={styles.block}>
          <View style={styles.row}>
            <CheckCircle size={26} weight="fill" color={colors.success} />
            <Text variant="heading" tone="success">
              {t('event.youreIn')}
            </Text>
          </View>
          <Text variant="small" tone="muted">
            {t('event.youreInBody')}
          </Text>
          <Button
            tone="secondary"
            label={t('event.addToCalendar')}
            icon={<CalendarPlus size={20} color={colors.text} />}
            onPress={async () =>
              setCalendarSaved((await addToCalendar(event, shareUrl)) === 'saved')
            }
          />
          <Notice tone="success" message={calendarSaved ? t('event.addedToCalendar') : null} />
          {leaveBlock(t('event.leave'))}
        </View>
      );
    case 'requested':
      return (
        <View style={styles.block}>
          <Notice message={t('event.requestSent')} />
          {leaveBlock(t('event.withdraw'))}
        </View>
      );
    case 'declined':
      return <Text tone="muted">{t('event.requestDeclined')}</Text>;
    case 'full':
      // Only paid events have a waitlist (their own panel offers it).
      return (
        <Button size="lg" block disabled label={t(event.price ? 'event.full' : 'event.fullFree')} />
      );
    case 'join':
      return (
        <View style={styles.block}>
          <Notice tone="danger" message={error} />
          {state.mode === 'approval' && (
            <TextField
              label={t('event.requestNoteLabel')}
              placeholder={t('event.requestNotePlaceholder')}
              value={note}
              onChangeText={setNote}
              maxLength={280}
              multiline
            />
          )}
          <Button
            size="lg"
            block
            label={state.mode === 'approval' ? t('event.sendRequest') : t('event.commit')}
            loading={join.isPending}
            onPress={submit}
          />
        </View>
      );
  }
}

const styles = StyleSheet.create({
  block: { gap: space[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2], flexWrap: 'wrap' },
  confirm: {
    gap: space[3],
    padding: space[4],
    ...handRadius,
    backgroundColor: colors.surfaceMuted,
  },
});
