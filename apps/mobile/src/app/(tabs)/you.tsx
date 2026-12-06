import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { Tag } from '@/components/chip';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { useMe, useTags } from '@/lib/queries';
import { colors, radius, space } from '@/lib/theme';

/** The profile as others will see it (7.1, self view), with links to edit and settings. */
export default function You() {
  const router = useRouter();
  const me = useMe();
  const tags = useTags();
  const p = me.data?.profile;
  if (!p) return null;
  const interests = (tags.data ?? []).filter((tag) => me.data?.interestIds.includes(tag.id));
  const meta = [`@${p.username}`, p.pronouns, p.neighbourhood].filter(Boolean).join(' · ');

  return (
    <Screen edges={[]} refreshing={me.isRefetching} onRefresh={() => void me.refetch()}>
      <View style={styles.header}>
        <Avatar name={p.displayName} size={64} />
        <View style={styles.flex}>
          <Text variant="title">{p.displayName}</Text>
          <Text tone="muted">{meta}</Text>
        </View>
      </View>
      {p.newToCity && (
        <View style={styles.newToCity}>
          <Text variant="smallStrong" style={{ color: colors.sky600 }}>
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
      <View style={styles.actions}>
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
    borderRadius: radius.pill,
    backgroundColor: colors.sky100,
  },
  section: { gap: space[2] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
