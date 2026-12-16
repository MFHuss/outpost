import { View } from 'react-native';
import { t } from '@outpost/i18n';
import { usePrivateScreen } from '@/lib/private-screen';
import {
  useDeletePrivateInterests,
  useMyCommunities,
  usePeople,
  usePrivacy,
  usePrivateInterests,
  useSetPrivacy,
  useSocialAction,
  useTags,
} from '@/lib/queries';
import { followCommunity, setBlocked, unblockById } from '@/lib/social-api';
import { QUIET_CATEGORIES, VISIBILITY_OPTIONS, followedCommunities } from '@/lib/social';
import { space } from '@/lib/theme';
import { Button } from './button';
import { Card } from './card';
import { ConfirmButton } from './confirm-button';
import { ErrorNotice } from './notice';
import { OptionRow } from './option-row';
import { PeopleList, PersonRow, UnnamedRow } from './person-row';
import { CardSkeletons, ErrorState } from './states';
import { Text } from './text';
import { ToggleRow } from './toggle-row';

/** Screens 9.2 (privacy) and 9.7 (blocked and muted), as cards on Settings. */
export function PrivacyCards() {
  return (
    <>
      <PrivacyCard />
      <PrivateInterestsCard />
      <BlockedCard />
    </>
  );
}

function PrivacyCard() {
  const privacy = usePrivacy();
  const set = useSetPrivacy();
  const communities = useMyCommunities();
  const follow = useSocialAction(followCommunity);
  const following = followedCommunities(communities.data ?? []);

  return (
    <Card title={t('privacy.title')}>
      {privacy.isPending ? (
        <CardSkeletons count={1} />
      ) : privacy.isError ? (
        <ErrorState onRetry={() => void privacy.refetch()} />
      ) : (
        <>
          <View accessibilityRole="radiogroup" style={{ gap: space[1] }}>
            <Text variant="bodyStrong">{t('privacy.defaultLabel')}</Text>
            {VISIBILITY_OPTIONS.map((o) => (
              <OptionRow
                key={o.value}
                label={t(o.label)}
                help={t(o.help)}
                selected={privacy.data.defaultAttendanceVisibility === o.value}
                onPress={() => set.mutate({ defaultAttendanceVisibility: o.value })}
              />
            ))}
          </View>
          <View>
            <Text variant="bodyStrong">{t('privacy.quietLabel')}</Text>
            {QUIET_CATEGORIES.map(({ key, label }) => (
              <ToggleRow
                key={key}
                label={t(label)}
                value={privacy.data.quietByTagCategory[key] === true}
                onChange={(on) => set.mutate({ quietByTagCategory: { [key]: on } })}
              />
            ))}
          </View>
          <ErrorNotice error={set.error} />
        </>
      )}

      <View>
        <Text variant="bodyStrong">{t('privacy.privateFollowsLabel')}</Text>
        <Text variant="small" tone="muted">
          {t('privacy.privateFollowsHelp')}
        </Text>
        {communities.isPending ? null : following.length === 0 ? (
          <Text variant="small" tone="muted">
            {t('privacy.noCommunities')}
          </Text>
        ) : (
          following.map((c) => (
            <ToggleRow
              key={c.slug}
              label={c.name}
              value={c.viewer.privateFollow}
              disabled={follow.isPending}
              onChange={(on) => follow.mutate({ slug: c.slug, privateFollow: on })}
            />
          ))
        )}
        <ErrorNotice error={follow.error} />
      </View>
    </Card>
  );
}

/** View and delete. Choosing them stays on the web for now, where the consent text lives. */
function PrivateInterestsCard() {
  const interests = usePrivateInterests();
  const tags = useTags();
  const remove = useDeletePrivateInterests();
  // Cover the app in the switcher and block capture while this card shows (MOB-8).
  usePrivateScreen(!!interests.data);
  // Switched off or not reachable: say nothing rather than show a broken card.
  if (!interests.data) return null;
  const chosen = (tags.data ?? []).filter((tag) => interests.data.tagIds.includes(tag.id));

  return (
    <Card title={t('privacy.privateInterestsLink')} body={t('privacy.privateInterestsHelp')}>
      {chosen.length === 0 ? (
        <Text tone="muted">{t('privateInterests.none')}</Text>
      ) : (
        <>
          <Text>{chosen.map((tag) => tag.label).join(', ')}</Text>
          <Text variant="small" tone="muted">
            {t('privateInterests.deleteHelp')}
          </Text>
          <ErrorNotice error={remove.error} />
          <ConfirmButton
            label={t('privateInterests.delete')}
            question={t('privateInterests.deleteHelp')}
            confirmLabel={t('privateInterests.delete')}
            loading={remove.isPending}
            onConfirm={() => remove.mutate()}
          />
        </>
      )}
    </Card>
  );
}

function BlockedCard() {
  const people = usePeople();
  const unblock = useSocialAction(setBlocked);
  const unblockId = useSocialAction(unblockById);
  return (
    <Card title={t('people.blockedAndMuted')} body={t('people.blockedAndMutedBody')}>
      <Text variant="bodyStrong">{t('people.blockedTab')}</Text>
      {people.isPending ? (
        <CardSkeletons count={1} />
      ) : people.isError ? (
        <ErrorState onRetry={() => void people.refetch()} />
      ) : (
        <>
          {people.data.blocked.length + people.data.blockedUnavailable.length === 0 ? (
            <Text variant="small" tone="muted">
              {t('people.noBlocked')}
            </Text>
          ) : (
            <PeopleList>
              {people.data.blocked.map((p) => (
                <PersonRow key={p.username} person={p}>
                  <Button
                    tone="secondary"
                    label={t('people.unblock')}
                    loading={unblock.isPending && unblock.variables?.username === p.username}
                    onPress={() => unblock.mutate({ username: p.username, blocked: false })}
                  />
                </PersonRow>
              ))}
              {/* No name or photo, whatever the reason the profile doesn't open (D002). */}
              {people.data.blockedUnavailable.map((id) => (
                <UnnamedRow key={id} label={t('people.unavailableAccount')}>
                  <Button
                    tone="secondary"
                    label={t('people.unblock')}
                    loading={unblockId.isPending && unblockId.variables === id}
                    onPress={() => unblockId.mutate(id)}
                  />
                </UnnamedRow>
              ))}
            </PeopleList>
          )}
          <ErrorNotice error={unblock.error ?? unblockId.error} />
          <Text variant="small" tone="muted">
            {people.data.mutedInviters > 0
              ? t('people.mutedCount', { count: people.data.mutedInviters })
              : t('people.noMuted')}
          </Text>
        </>
      )}
    </Card>
  );
}
