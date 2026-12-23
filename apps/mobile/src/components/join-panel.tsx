import { useNavigation, useRouter } from 'expo-router';
import { CalendarPlus, CheckCircle } from 'phosphor-react-native';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { StyleSheet, View, type Text as RNText } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { joinEventSchema } from '@outpost/validation';
import { errorCode, errorKey } from '@/lib/api';
import { setPendingPath } from '@/lib/auth';
import { addToCalendar } from '@/lib/calendar';
import type { JoinPanelState } from '@/lib/event-state';
import { useParticipation } from '@/lib/queries';
import { colors, radius, space } from '@/lib/theme';
import { Button } from './button';
import { Notice } from './notice';
import { Text } from './text';
import { TextField } from './text-field';
import { useRevealWhen } from './screen';

type Detail = Schemas['EventDetailDto'];

/** Given to the first thing in the join section, for a screen reader the bar sends there. */
export type StartRef = (node: View | RNText | null) => void;

/** "I can't make it" on a free plan, or taking a request back. Asks first, in place. */
export function LeaveFree({ event, label }: { event: Detail; label: string }) {
  const { leave } = useParticipation(event.id, event.slug);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button tone="quiet" flush label={label} onPress={() => setAsking(true)} />;
  return (
    <View style={styles.confirm} accessibilityLabel={label}>
      <Text variant="small">{t('event.leaveConfirm')}</Text>
      <Notice tone="danger" message={error} />
      <View style={styles.row}>
        <Button
          tone="secondary"
          label={t('event.leaveYes')}
          loading={leave.isPending}
          onPress={() =>
            leave.mutate(undefined, {
              onSuccess: () => setAsking(false),
              onError: (e) => setError(tDynamic(errorKey(e))),
            })
          }
        />
        <Button tone="quiet" label={t('event.keep')} onPress={() => setAsking(false)} />
      </View>
    </View>
  );
}

/** The one primary action on the event page, in whatever state the person is in (4.1, 4.4, 4.5). */
export function JoinPanel({
  event,
  state,
  invite,
  shareUrl,
  startRef,
}: {
  event: Detail;
  state: JoinPanelState;
  invite?: string;
  shareUrl: string;
  startRef?: StartRef;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const { join } = useParticipation(event.id, event.slug);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The note opens the keyboard over the lower half of the page, so it moves up out of the way.
  const [writing, setWriting] = useState(false);
  const noteRef = useRevealWhen(writing);
  const [calendarSaved, setCalendarSaved] = useState(false);
  const returnPath = `/e/${event.slug}${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`;

  async function submit() {
    const parsed = joinEventSchema.safeParse({ note: note.trim() || undefined, invite });
    if (!parsed.success) {
      setError(tDynamic(parsed.error.issues[0]?.message ?? 'errors.generic'));
      return;
    }
    setError(null);
    // A light tap. Not every phone has haptics; that's fine.
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    join.mutate(parsed.data, {
      // Going: the screen after joining (4.5). A request stays here.
      onSuccess: (res) => {
        if (res.status === 'going' && navigation.isFocused()) {
          router.push({ pathname: '/e/[slug]/in', params: { slug: event.slug } });
        }
      },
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
        <View style={styles.block}>
          <Button
            ref={startRef}
            size="lg"
            block
            label={t('event.signInToJoin')}
            onPress={() => {
              setPendingPath(returnPath);
              router.push('/sign-in');
            }}
          />
          <Text variant="small" tone="muted">
            {t('eventPage.noAccount')}
          </Text>
        </View>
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
          <LeaveFree event={event} label={t('event.leave')} />
        </View>
      );
    case 'requested':
      return (
        <View style={styles.block}>
          <Notice message={t('event.requestSent')} />
          <LeaveFree event={event} label={t('event.withdraw')} />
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
            <View ref={noteRef}>
              <TextField
                label={t('event.requestNoteLabel')}
                placeholder={t('event.requestNotePlaceholder')}
                value={note}
                onChangeText={setNote}
                onFocus={() => setWriting(true)}
                onBlur={() => setWriting(false)}
                maxLength={280}
                multiline
              />
            </View>
          )}
          <Button
            // With a note to write first, the line above it is where to start.
            ref={state.mode === 'approval' ? undefined : startRef}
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
    width: '100%',
    gap: space[3],
    padding: space[4],
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
});
