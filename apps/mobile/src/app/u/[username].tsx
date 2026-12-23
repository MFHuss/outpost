import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { SealCheck } from 'phosphor-react-native';
import { StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { Tag } from '@/components/chip';
import { ConfirmButton } from '@/components/confirm-button';
import { EventList } from '@/components/event-card';
import { ErrorNotice, Notice } from '@/components/notice';
import { ReportButton } from '@/components/report-button';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { ApiRequestError, errorKey } from '@/lib/api';
import { usePerson, useSocialAction } from '@/lib/queries';
import { savePerson, setBlocked, setInvitesMuted, unsavePerson } from '@/lib/social-api';
import { colors, radius, space } from '@/lib/theme';

const DAY: Intl.DateTimeFormatOptions = {
  month: 'long',
  day: 'numeric',
};

/**
 * Screen 7.1. The API decides what this viewer may see (social-model.md):
 * strangers get name, photo, interests and communities; friends also get plans
 * and "open to plans". Someone who blocked the viewer is simply not found.
 */
export default function PersonPage() {
  const { username } = useLocalSearchParams<{ username: string }>();
  const query = usePerson(username);

  if (query.isPending) {
    return (
      <Screen edges={['bottom']}>
        <CardSkeletons count={1} />
      </Screen>
    );
  }
  if (query.isError) {
    const missing = query.error instanceof ApiRequestError && query.error.status === 404;
    return (
      <Screen edges={['bottom']}>
        {missing ? (
          <EmptyCard message={t('people.notFound')} />
        ) : (
          <ErrorState onRetry={() => void query.refetch()} />
        )}
      </Screen>
    );
  }
  return (
    <Profile
      data={query.data}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    />
  );
}

function Profile({
  data,
  onRefresh,
  refreshing,
}: {
  data: Schemas['PersonProfileDto'];
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const router = useRouter();
  const { person, relationship: rel, interests, communities, plans, openToPlans } = data;
  const name = person.displayName;
  const meta = [
    `@${person.username}`,
    !rel.blocked && person.pronouns,
    !rel.blocked && person.neighbourhood,
  ]
    .filter(Boolean)
    .join(' · ');

  const save = useSocialAction(() => savePerson(person.username));
  const unsave = useSocialAction(() => unsavePerson(person.username));
  const block = useSocialAction((blocked: boolean) =>
    setBlocked({ username: person.username, blocked }),
  );
  const mute = useSocialAction((muted: boolean) =>
    setInvitesMuted({ username: person.username, muted }),
  );

  const header = (
    <View style={styles.header}>
      <Avatar name={name} size={64} />
      <View style={styles.flex}>
        <View style={styles.inline}>
          <Text variant="title" numberOfLines={1} style={styles.flex}>
            {name}
          </Text>
          {person.verified && !rel.blocked && (
            <View accessible accessibilityLabel={t('people.verified')}>
              <SealCheck size={24} weight="fill" color={colors.info} />
            </View>
          )}
        </View>
        <Text tone="muted">{meta}</Text>
      </View>
    </View>
  );

  // 10.2: once blocked, only the way back out is shown.
  if (rel.blocked) {
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ title: name }} />
        {header}
        <Card>
          <Text variant="bodyStrong">{t('people.blocked', { name })}</Text>
          <Text variant="small" tone="muted">
            {t('people.blockedBody')}
          </Text>
          <ErrorNotice error={block.error} />
          <Button
            tone="secondary"
            label={t('people.unblock')}
            loading={block.isPending}
            onPress={() => block.mutate(false)}
          />
        </Card>
      </Screen>
    );
  }

  const failure = save.error ?? unsave.error ?? block.error ?? mute.error;

  return (
    <Screen edges={['bottom']} refreshing={refreshing} onRefresh={onRefresh}>
      <Stack.Screen options={{ title: name }} />
      {header}

      <View style={styles.wrap}>
        {person.newToCity && (
          <View style={[styles.pill, { backgroundColor: colors.surfaceMuted }]}>
            <Text variant="smallStrong" style={{ color: colors.info }}>
              {t('people.newToCity')}
            </Text>
          </View>
        )}
        {rel.friends && (
          <View style={[styles.pill, { backgroundColor: colors.successSurface }]}>
            <Text variant="smallStrong" style={{ color: colors.success }}>
              {t('people.friends')}
            </Text>
          </View>
        )}
      </View>

      {rel.metAt && (
        <Text variant="small" tone="muted">
          {`${t('people.metAt', { title: rel.metAt.eventTitle })}, ${formatInZone(rel.metAt.date, 'America/Edmonton', DAY)}`}
        </Text>
      )}

      {person.bio ? <Text>{person.bio}</Text> : null}

      {openToPlans && (
        <View style={styles.open}>
          <Text variant="bodyStrong" style={{ color: colors.text }}>
            {rel.self
              ? t('openToPlans.yours', { text: openToPlans.text })
              : t('people.openToPlans', { text: openToPlans.text })}
          </Text>
        </View>
      )}

      {rel.self ? (
        <View style={styles.gap}>
          <Text variant="small" tone="muted">
            {t('people.you')}
          </Text>
          <View style={styles.wrap}>
            <Button
              tone="secondary"
              label={t('you.editProfile')}
              onPress={() => router.push('/edit-profile')}
            />
            <Button
              tone="secondary"
              label={t('openToPlans.title')}
              onPress={() => router.push('/open-to-plans')}
            />
          </View>
        </View>
      ) : (
        <View style={styles.gap}>
          {rel.savedMe && !rel.saved && (
            <Text variant="small">{t('people.savedYouNote', { name })}</Text>
          )}
          <View style={styles.wrap}>
            {rel.saved ? (
              <>
                {!rel.friends && (
                  <View style={[styles.pill, { backgroundColor: colors.surfaceMuted }]}>
                    <Text variant="bodyStrong">{t('people.saved')}</Text>
                  </View>
                )}
                <ConfirmButton
                  label={t('people.unsave')}
                  question={t('people.unsaveConfirm', { name })}
                  confirmLabel={t('people.unsave')}
                  loading={unsave.isPending}
                  onConfirm={() => unsave.mutate()}
                />
              </>
            ) : (
              <Button
                label={rel.savedMe ? t('people.saveBack') : t('people.save')}
                loading={save.isPending}
                onPress={() => save.mutate()}
              />
            )}
          </View>
          <View style={styles.wrap}>
            {rel.friends &&
              (rel.invitesMuted ? (
                <View style={styles.gap}>
                  <Text variant="small">{t('people.mutedInvites', { name })}</Text>
                  <Button
                    tone="quiet"
                    label={t('people.unmuteInvites', { name })}
                    loading={mute.isPending}
                    onPress={() => mute.mutate(false)}
                  />
                </View>
              ) : (
                <Button
                  tone="secondary"
                  label={t('people.muteInvites', { name })}
                  loading={mute.isPending}
                  onPress={() => mute.mutate(true)}
                />
              ))}
            <ConfirmButton
              tone="quiet"
              label={t('people.block')}
              question={t('people.blockConfirm', { name })}
              confirmLabel={t('people.block')}
              loading={block.isPending}
              onConfirm={() => block.mutate(true)}
            />
          </View>
          {failure ? <Notice tone="danger" message={tDynamic(errorKey(failure))} /> : null}
        </View>
      )}

      {interests.length > 0 && (
        <View style={styles.gap}>
          <Text variant="smallStrong" tone="muted">
            {t('people.interests')}
          </Text>
          <View style={styles.wrap}>
            {interests.map((tag) => (
              <Tag key={tag.id} label={tag.label} />
            ))}
          </View>
        </View>
      )}

      {communities.length > 0 && (
        <View style={styles.gap}>
          <Text variant="smallStrong" tone="muted">
            {t('people.communities')}
          </Text>
          <View style={styles.wrap}>
            {communities.map((c) => (
              <Button
                key={c.slug}
                tone="secondary"
                label={c.name}
                onPress={() => router.push(`/c/${encodeURIComponent(c.slug)}` as never)}
              />
            ))}
          </View>
        </View>
      )}

      <View style={styles.gap}>
        <Text variant="heading">{t('people.plans')}</Text>
        {plans.length === 0 ? (
          <Text tone="muted">{t('people.noPlans')}</Text>
        ) : (
          <EventList events={plans} />
        )}
      </View>

      {!rel.self && (
        <ReportButton
          target={{ type: 'user', id: person.id }}
          label={t('people.report', { name })}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  flex: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  gap: { gap: space[3] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
  pill: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: space[3],
    paddingVertical: space[1],
    borderRadius: radius.pill,
  },
  open: { padding: space[4], borderRadius: radius.lg, backgroundColor: colors.accentSurface },
});
