import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { usePeopleAtEvent, useSocialAction } from '@/lib/queries';
import { savePerson, sendFeedback } from '@/lib/social-api';
import { space } from '@/lib/theme';
import { Button } from './button';
import { Card } from './card';
import { ErrorNotice } from './notice';
import { PeopleList, PersonRow } from './person-row';
import { Text } from './text';

/**
 * Screens 4.13 and 7.2, shown on the event page once it's over: "would you go
 * again?" (only the host team sees a total) and saving people you met.
 */
export function AfterEvent({ eventId }: { eventId: string }) {
  const data = usePeopleAtEvent(eventId, true);
  const feedback = useSocialAction(sendFeedback);
  const save = useSocialAction((username: string) => savePerson(username, eventId));

  if (data.isPending || data.isError) return null;
  const { people, feedbackGiven } = data.data;

  return (
    <Card tone="warm" title={t('event.howWasIt')}>
      {feedbackGiven ? (
        <Text variant="small" accessibilityLiveRegion="polite">
          {t('event.feedbackThanks')}
        </Text>
      ) : (
        <View style={styles.wrap}>
          {[true, false].map((yes) => (
            <Button
              key={String(yes)}
              tone="secondary"
              label={yes ? t('event.wouldGoAgain') : t('event.wouldNotGoAgain')}
              disabled={feedback.isPending}
              onPress={() => feedback.mutate({ eventId, wouldGoAgain: yes })}
            />
          ))}
        </View>
      )}
      <ErrorNotice error={feedback.error} />

      <Text variant="subheading">{t('event.saveWhoYouMet')}</Text>
      <Text variant="small" tone="muted">
        {t('event.saveWhoYouMetBody')}
      </Text>
      {people.length === 0 ? (
        <Text variant="small" tone="muted">
          {t('event.nobodyToSave')}
        </Text>
      ) : (
        <PeopleList>
          {people.map((p) => (
            <PersonRow key={p.person.username} person={p.person}>
              {p.friends ? (
                <Text variant="small" tone="muted">
                  {t('people.friends')}
                </Text>
              ) : p.saved ? (
                <Text variant="small" tone="success">
                  {t('people.saved')}
                </Text>
              ) : (
                <Button
                  tone="secondary"
                  label={t('people.save')}
                  loading={save.isPending && save.variables === p.person.username}
                  onPress={() => save.mutate(p.person.username)}
                />
              )}
            </PersonRow>
          ))}
        </PeopleList>
      )}
      <ErrorNotice error={save.error} />
    </Card>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
