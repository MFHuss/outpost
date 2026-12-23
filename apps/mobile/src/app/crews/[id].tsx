import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ConfirmButton } from '@/components/confirm-button';
import { ErrorNotice } from '@/components/notice';
import { PeopleList, PersonRow } from '@/components/person-row';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { useCrews, usePeople, useSocialAction } from '@/lib/queries';
import { deleteCrew, setCrewMember } from '@/lib/social-api';

/** Screen 7.4, crew detail: who's in it, add friends, remove people, delete. Members must be friends; the API checks too. */
export default function Crew() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const crews = useCrews();
  const people = usePeople();
  const change = useSocialAction(setCrewMember);
  const remove = useSocialAction((crewId: string) => deleteCrew(crewId));

  if (crews.isPending || people.isPending) {
    return (
      <Screen edges={['bottom']}>
        <CardSkeletons count={2} />
      </Screen>
    );
  }
  if (crews.isError || people.isError) {
    return (
      <Screen edges={['bottom']}>
        <ErrorState
          onRetry={() => {
            void crews.refetch();
            void people.refetch();
          }}
        />
      </Screen>
    );
  }

  const crew = crews.data.find((c) => c.id === id);
  if (!crew) {
    return (
      <Screen edges={['bottom']}>
        <EmptyCard message={t('crews.notFound')}>
          <Button
            tone="secondary"
            label={t('crews.title')}
            onPress={() => router.replace('/crews')}
          />
        </EmptyCard>
      </Screen>
    );
  }

  const inCrew = new Set(crew.members.map((m) => m.username));
  const addable = people.data.friends.filter((f) => !inCrew.has(f.username));
  const busy = (username: string) => change.isPending && change.variables?.username === username;

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: crew.name }} />
      <Text variant="title">{crew.name}</Text>
      <Text tone="muted">{t('crews.members', { count: crew.members.length })}</Text>
      <ErrorNotice error={change.error ?? remove.error} />

      <Card title={t('crews.inCrew')}>
        {crew.members.length === 0 ? (
          <Text tone="muted">{t('crews.noMembers')}</Text>
        ) : (
          <PeopleList>
            {crew.members.map((m) => (
              <PersonRow key={m.username} person={m}>
                <Button
                  tone="quiet"
                  label={t('crews.remove')}
                  accessibilityLabel={t('crews.removePerson', { name: m.displayName })}
                  loading={busy(m.username)}
                  onPress={() => change.mutate({ id: crew.id, username: m.username, add: false })}
                />
              </PersonRow>
            ))}
          </PeopleList>
        )}
      </Card>

      <Card title={t('crews.add')}>
        {people.data.friends.length === 0 ? (
          <Text tone="muted">{t('crews.noFriends')}</Text>
        ) : addable.length === 0 ? (
          <Text tone="muted">{t('crews.allIn')}</Text>
        ) : (
          <PeopleList>
            {addable.map((f) => (
              <PersonRow key={f.username} person={f}>
                <Button
                  tone="secondary"
                  label={t('crews.add')}
                  accessibilityLabel={t('crews.addPerson', { name: f.displayName })}
                  loading={busy(f.username)}
                  onPress={() => change.mutate({ id: crew.id, username: f.username, add: true })}
                />
              </PersonRow>
            ))}
          </PeopleList>
        )}
      </Card>

      <ConfirmButton
        tone="quiet"
        label={t('crews.delete')}
        question={t('crews.deleteConfirm', { name: crew.name })}
        confirmLabel={t('crews.delete')}
        loading={remove.isPending}
        onConfirm={() => remove.mutate(crew.id, { onSuccess: () => router.replace('/crews') })}
      />
    </Screen>
  );
}
