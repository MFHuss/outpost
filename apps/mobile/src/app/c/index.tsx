import { useRouter } from 'expo-router';
import { Plus } from 'phosphor-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { CommunityList } from '@/components/community-card';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { useCommunities, useMyCommunities } from '@/lib/queries';
import { colors, space } from '@/lib/theme';

/** Browse and search communities (Explore's "Communities", identity-communities.md). */
export default function Communities() {
  const router = useRouter();
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const all = useCommunities(q, '');
  const mine = useMyCommunities();
  const filtered = !!q;
  const mineIds = new Set((mine.data ?? []).map((c) => c.id));
  const others = (all.data ?? []).filter((c) => filtered || !mineIds.has(c.id));

  return (
    <Screen
      edges={['bottom']}
      refreshing={all.isRefetching}
      onRefresh={() => {
        void all.refetch();
        void mine.refetch();
      }}
    >
      <View style={styles.gap}>
        <Text variant="title">{t('community.explore')}</Text>
        <Text tone="muted">{t('community.exploreBody')}</Text>
        <Button
          tone="secondary"
          label={t('community.new')}
          icon={<Plus size={20} color={colors.text} />}
          onPress={() => router.push('/c/new')}
        />
      </View>

      <View style={styles.search}>
        <View style={styles.flex}>
          <TextField
            label={t('community.searchLabel')}
            placeholder={t('community.searchPlaceholder')}
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={() => setQ(draft.trim())}
            returnKeyType="search"
            maxLength={100}
            autoCorrect={false}
          />
        </View>
        <View style={styles.searchButton}>
          <Button label={t('explore.search')} onPress={() => setQ(draft.trim())} />
        </View>
      </View>

      {!filtered && (mine.data?.length ?? 0) > 0 && (
        <View style={styles.gap}>
          <Text variant="heading">{t('community.yours')}</Text>
          <CommunityList communities={mine.data ?? []} />
        </View>
      )}

      <View style={styles.gap}>
        {filtered && (
          <Button
            tone="quiet"
            label={t('explore.clear')}
            onPress={() => {
              setDraft('');
              setQ('');
            }}
          />
        )}
        {all.isPending ? (
          <CardSkeletons count={3} />
        ) : all.isError ? (
          <ErrorState onRetry={() => void all.refetch()} />
        ) : others.length ? (
          <CommunityList communities={others} />
        ) : (
          (filtered || (mine.data?.length ?? 0) === 0) && (
            <EmptyCard message={t('community.none')} />
          )
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space[4] },
  flex: { flex: 1 },
  search: { flexDirection: 'row', alignItems: 'flex-end', gap: space[2] },
  // Level with the middle of the field.
  searchButton: { marginBottom: 2 },
});
