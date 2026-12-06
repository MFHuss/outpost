import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ErrorNotice } from '@/components/notice';
import { PeopleList, PersonRow } from '@/components/person-row';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { usePeople, useSocialAction } from '@/lib/queries';
import { savePerson } from '@/lib/social-api';
import { space } from '@/lib/theme';

/** Screen 7.3: friends, people you saved, people who saved you. Blocked people live in Settings (9.7). */
export default function People() {
  const router = useRouter();
  const people = usePeople();
  const save = useSocialAction((username: string) => savePerson(username));

  return (
    <Screen
      edges={['bottom']}
      refreshing={people.isRefetching}
      onRefresh={() => void people.refetch()}
    >
      <View style={styles.head}>
        <Text variant="title">{t('people.title')}</Text>
        <Button tone="secondary" label={t('crews.title')} onPress={() => router.push('/crews')} />
      </View>
      {people.isPending ? (
        <CardSkeletons count={2} />
      ) : people.isError ? (
        <ErrorState onRetry={() => void people.refetch()} />
      ) : (
        <>
          <ErrorNotice error={save.error} />
          <Card title={t('people.friendsTab')}>
            {people.data.friends.length === 0 ? (
              <Text tone="muted">{t('people.noFriends')}</Text>
            ) : (
              <PeopleList>
                {people.data.friends.map((p) => (
                  <PersonRow key={p.username} person={p} />
                ))}
              </PeopleList>
            )}
          </Card>
          <Card title={t('people.savedYouTab')}>
            {people.data.savedMe.length === 0 ? (
              <Text tone="muted">{t('people.noSavedYou')}</Text>
            ) : (
              <PeopleList>
                {people.data.savedMe.map((p) => (
                  <PersonRow key={p.username} person={p}>
                    <Button
                      label={t('people.saveBack')}
                      loading={save.isPending && save.variables === p.username}
                      onPress={() => save.mutate(p.username)}
                    />
                  </PersonRow>
                ))}
              </PeopleList>
            )}
          </Card>
          <Card title={t('people.metAtTab')}>
            {people.data.metAt.length === 0 ? (
              <Text tone="muted">{t('people.noMetAt')}</Text>
            ) : (
              <PeopleList>
                {people.data.metAt.map((m) => (
                  <PersonRow
                    key={m.person.username}
                    person={m.person}
                    detail={m.eventTitle ? t('people.metAt', { title: m.eventTitle }) : undefined}
                  />
                ))}
              </PeopleList>
            )}
          </Card>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: space[3] },
});
