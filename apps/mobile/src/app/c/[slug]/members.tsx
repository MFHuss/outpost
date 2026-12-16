import { Stack, useLocalSearchParams } from 'expo-router';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ConfirmButton } from '@/components/confirm-button';
import { ErrorNotice } from '@/components/notice';
import { PeopleList, PersonRow } from '@/components/person-row';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { View, StyleSheet } from 'react-native';
import { useCommunity, useCommunityMembers, useMe, useSocialAction } from '@/lib/queries';
import { decideMember, removeMember, setMemberRole } from '@/lib/social-api';
import { hiddenListMessage, isHostRole, memberActions, memberDetail } from '@/lib/social';
import { space } from '@/lib/theme';

/** Screens 6.2 and 6.4: members (hosts, then friends, then everyone), and the host's tools for requests and roles. */
export default function Members() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const community = useCommunity(slug);
  const members = useCommunityMembers(slug);
  const me = useMe();
  const decide = useSocialAction(decideMember);
  const role = useSocialAction(setMemberRole);
  const remove = useSocialAction(removeMember);

  if (community.isPending || members.isPending) {
    return (
      <Screen edges={['bottom']}>
        <CardSkeletons count={3} />
      </Screen>
    );
  }
  if (community.isError || members.isError) {
    return (
      <Screen edges={['bottom']}>
        <ErrorState
          onRetry={() => {
            void community.refetch();
            void members.refetch();
          }}
        />
      </Screen>
    );
  }

  const c = community.data;
  const list = members.data;
  const viewerRole = c.viewer.role;
  const hosting = isHostRole(viewerRole);
  const myUsername = me.data?.profile?.username;
  const failure = decide.error ?? role.error ?? remove.error;

  return (
    <Screen
      edges={['bottom']}
      refreshing={members.isRefetching}
      onRefresh={() => void members.refetch()}
    >
      <Stack.Screen options={{ title: t('community.members') }} />
      <View style={styles.gap}>
        <Text variant="title">{c.name}</Text>
        <Text tone="muted">{t('community.membersCount', { count: list.count })}</Text>
      </View>
      <ErrorNotice error={failure} />

      {hosting && (
        <Card title={t('community.requests')}>
          {list.pending.length === 0 ? (
            <Text tone="muted">{t('community.noRequests')}</Text>
          ) : (
            <PeopleList>
              {list.pending.map((p) => (
                <View key={p.username} style={styles.request}>
                  <PersonRow person={p} />
                  <View style={styles.actions}>
                    <Button
                      label={t('community.approve')}
                      loading={decide.isPending && decide.variables?.username === p.username}
                      onPress={() => decide.mutate({ slug, username: p.username, approve: true })}
                    />
                    <Button
                      tone="secondary"
                      label={t('community.decline')}
                      disabled={decide.isPending}
                      onPress={() => decide.mutate({ slug, username: p.username, approve: false })}
                    />
                  </View>
                </View>
              ))}
            </PeopleList>
          )}
        </Card>
      )}

      {hosting && list.declined.length > 0 && (
        <Card title={t('community.declinedRequests')} body={t('community.declinedRequestsHelp')}>
          <PeopleList>
            {list.declined.map((p) => (
              <View key={p.username} style={styles.request}>
                <PersonRow person={p} />
                <View style={styles.actions}>
                  <Button
                    tone="secondary"
                    label={t('community.approve')}
                    loading={decide.isPending && decide.variables?.username === p.username}
                    onPress={() => decide.mutate({ slug, username: p.username, approve: true })}
                  />
                </View>
              </View>
            ))}
          </PeopleList>
        </Card>
      )}

      {!list.visible ? (
        <EmptyCard message={hiddenListMessage(c.memberListVisibility)} />
      ) : (
        <Card title={hosting ? t('community.members') : undefined}>
          <PeopleList>
            {list.members.map((m) => {
              const { canChangeRole, canRemove } = memberActions(
                viewerRole,
                m.role,
                m.person.username === myUsername,
              );
              return (
                <View key={m.person.username} style={styles.request}>
                  <PersonRow person={m.person} detail={memberDetail(m)} />
                  {(canChangeRole || canRemove) && (
                    <View style={styles.actions}>
                      {canChangeRole && (
                        <Button
                          tone="secondary"
                          label={
                            m.role === 'host' ? t('community.removeHost') : t('community.makeHost')
                          }
                          loading={role.isPending && role.variables?.username === m.person.username}
                          onPress={() =>
                            role.mutate({
                              slug,
                              username: m.person.username,
                              role: m.role === 'host' ? 'member' : 'host',
                            })
                          }
                        />
                      )}
                      {canRemove && (
                        <ConfirmButton
                          tone="quiet"
                          label={t('community.removeMember')}
                          question={t('community.removeConfirm', { name: m.person.displayName })}
                          confirmLabel={t('community.removeMember')}
                          loading={
                            remove.isPending && remove.variables?.username === m.person.username
                          }
                          onConfirm={() => remove.mutate({ slug, username: m.person.username })}
                        />
                      )}
                    </View>
                  )}
                </View>
              );
            })}
          </PeopleList>
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space[1] },
  request: { gap: space[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
});
