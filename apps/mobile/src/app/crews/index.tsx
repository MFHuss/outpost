import { useRouter } from 'expo-router';
import { CaretRight } from 'phosphor-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ErrorNotice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { useCrews, useSocialAction } from '@/lib/queries';
import { createCrew } from '@/lib/social-api';
import { colors, radius, shadows, space } from '@/lib/theme';

const CREW_NAME_MAX = 40;

/** Screen 7.4: private groups of friends. Only the owner sees them. */
export default function Crews() {
  const router = useRouter();
  const crews = useCrews();
  const [name, setName] = useState('');
  const create = useSocialAction((n: string) => createCrew(n));

  return (
    <Screen
      edges={['bottom']}
      refreshing={crews.isRefetching}
      onRefresh={() => void crews.refetch()}
    >
      <View style={styles.gap}>
        <Text variant="title">{t('crews.title')}</Text>
        <Text tone="muted">{t('crews.body')}</Text>
      </View>

      {crews.isPending ? (
        <CardSkeletons count={2} />
      ) : crews.isError ? (
        <ErrorState onRetry={() => void crews.refetch()} />
      ) : crews.data.length === 0 ? (
        <EmptyCard message={t('crews.empty')} />
      ) : (
        <View style={styles.gap}>
          {crews.data.map((c) => (
            <Pressable
              key={c.id}
              accessibilityRole="link"
              accessibilityLabel={`${c.name}, ${t('crews.members', { count: c.members.length })}`}
              onPress={() => router.push(`/crews/${c.id}` as never)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.canvas }]}
            >
              <View style={styles.flex}>
                <Text variant="subheading" numberOfLines={1}>
                  {c.name}
                </Text>
                <Text variant="small" tone="muted">
                  {t('crews.members', { count: c.members.length })}
                </Text>
              </View>
              <CaretRight size={20} color={colors.textMuted} />
            </Pressable>
          ))}
        </View>
      )}

      <Card title={t('crews.new')}>
        <TextField
          label={t('crews.nameLabel')}
          placeholder={t('crews.namePlaceholder')}
          value={name}
          onChangeText={setName}
          maxLength={CREW_NAME_MAX}
          returnKeyType="done"
        />
        <ErrorNotice error={create.error} />
        <Button
          label={t('crews.create')}
          loading={create.isPending}
          disabled={!name.trim()}
          onPress={() =>
            create.mutate(name.trim(), {
              onSuccess: () => setName(''),
            })
          }
        />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space[3] },
  flex: { flex: 1, gap: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[4],
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
});
