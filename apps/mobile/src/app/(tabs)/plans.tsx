import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FilterChip } from '@/components/chip';
import { ErrorNotice } from '@/components/notice';
import { PlanDays } from '@/components/plan-list';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { usePlans, type PlansTab } from '@/lib/queries';
import { space } from '@/lib/theme';

const TABS: PlansTab[] = ['going', 'hosting', 'past'];
const EMPTY = {
  going: 'plans.empty',
  hosting: 'plans.emptyHosting',
  past: 'plans.emptyPast',
} as const;

/** Screen 8.1. */
export default function Plans() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<PlansTab>(TABS.find((x) => x === params.tab) ?? 'going');
  // A link to another tab can arrive while this screen is already open.
  const [seen, setSeen] = useState(params.tab);
  if (params.tab !== seen) {
    setSeen(params.tab);
    const asked = TABS.find((x) => x === params.tab);
    if (asked) setTab(asked);
  }
  const plans = usePlans(tab);

  return (
    <PlanDays
      events={plans.data ?? []}
      header={
        <View style={styles.header}>
          <View style={styles.tabs}>
            {TABS.map((x) => (
              <FilterChip
                key={x}
                label={t(`plans.${x}`)}
                selected={x === tab}
                onPress={() => setTab(x)}
              />
            ))}
          </View>
          {/* What was there stays when it can't be loaded again. */}
          <ErrorNotice error={plans.isRefetchError ? plans.error : null} />
        </View>
      }
      empty={
        plans.isPending ? (
          <CardSkeletons rows />
        ) : plans.isLoadingError ? (
          <ErrorState onRetry={() => void plans.refetch()} />
        ) : (
          <EmptyCard message={t(EMPTY[tab])}>
            <Button
              tone="secondary"
              label={tab === 'hosting' ? t('create.title') : t('home.explore')}
              onPress={() => router.navigate(tab === 'hosting' ? '/create' : '/explore')}
            />
          </EmptyCard>
        )
      }
      onRefresh={() => plans.refetch()}
    />
  );
}

const styles = StyleSheet.create({
  header: { gap: space[4] },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
