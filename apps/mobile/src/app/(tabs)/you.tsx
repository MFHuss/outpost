import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { Tag } from '@/components/chip';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { useMe, usePerson, useTags } from '@/lib/queries';
import { colors, radius, space } from '@/lib/theme';

/** The profile as others will see it (7.1, self view), with links to edit and settings. */
export default function You() {
  const router = useRouter();
  const me = useMe();
  const tags = useTags();
  // The self view of the profile carries the open-to-plans status (2.2).
  const self = usePerson(me.data?.profile?.username ?? '');
  const p = me.data?.profile;
  if (!p) return null;
  const openToPlans = self.data?.openToPlans;
  const interests = (tags.data ?? []).filter((tag) => me.data?.interestIds.includes(tag.id));
  const meta = [`@${p.username}`, p.pronouns, p.neighbourhood].filter(Boolean).join(' · ');

  return (
    <Screen
      edges={[]}
      refreshing={me.isRefetching}
      onRefresh={() => {
        void me.refetch();
        void self.refetch();
      }}
    >
      <View style={styles.header}>
        <Avatar name={p.displayName} size={64} />
        <View style={styles.flex}>
          <Text variant="title">{p.displayName}</Text>
          <Text tone="muted">{meta}</Text>
        </View>
      </View>
      {p.newToCity && (
        <View style={styles.newToCity}>
          <Text variant="smallStrong" style={{ color: colors.info }}>
            {t('you.newToCity')}
          </Text>
        </View>
      )}
      {p.bio ? <Text>{p.bio}</Text> : null}
      {interests.length > 0 && (
        <View style={styles.section}>
          <Text variant="smallStrong" tone="muted">
            {t('you.interests')}
          </Text>
          <View style={styles.wrap}>
            {interests.map((tag) => (
              <Tag key={tag.id} label={tag.label} />
            ))}
          </View>
        </View>
      )}
      <Card
        title={t('openToPlans.title')}
        body={
          openToPlans ? t('openToPlans.yours', { text: openToPlans.text }) : t('openToPlans.body')
        }
      >
        <Button
          tone="secondary"
          label={t('openToPlans.title')}
          onPress={() => router.push('/open-to-plans')}
        />
      </Card>
      <View style={styles.actions}>
        <Button tone="secondary" label={t('you.people')} onPress={() => router.push('/people')} />
        <Button tone="secondary" label={t('you.crews')} onPress={() => router.push('/crews')} />
        <Button tone="secondary" label={t('community.explore')} onPress={() => router.push('/c')} />
        <Button
          tone="secondary"
          label={t('pay.methodsTitle')}
          onPress={() => router.push('/payment-methods')}
        />
        <Button
          tone="secondary"
          label={t('pay.payoutsTitle')}
          onPress={() => router.push('/payouts')}
        />
        <Button
          tone="secondary"
          label={`@${p.username}`}
          onPress={() => router.push(`/u/${encodeURIComponent(p.username)}` as never)}
        />
        <Button
          tone="secondary"
          label={t('you.editProfile')}
          onPress={() => router.push('/edit-profile')}
        />
        <Button
          tone="secondary"
          label={t('you.settings')}
          onPress={() => router.push('/settings')}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  flex: { flex: 1 },
  newToCity: {
    alignSelf: 'flex-start',
    paddingHorizontal: space[3],
    paddingVertical: space[1],
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceMuted,
  },
  section: { gap: space[2] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
