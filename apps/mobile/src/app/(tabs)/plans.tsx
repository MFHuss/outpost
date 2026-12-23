import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { EventList } from '@/components/event-card';
import { Screen } from '@/components/screen';
import { CardSkeletons, EmptyCard, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { usePlans, type PlansTab } from '@/lib/queries';
import { colors } from '@/lib/theme';

const TABS: PlansTab[] = ['going', 'hosting', 'past'];

/** Screen 8.1. */
export default function Plans() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<PlansTab>(TABS.find((x) => x === params.tab) ?? 'going');
  const plans = usePlans(tab);
  const empty =
    tab === 'going'
      ? t('plans.empty')
      : tab === 'hosting'
        ? t('plans.emptyHosting')
        : t('plans.emptyPast');

  return (
    <Screen edges={[]} refreshing={plans.isRefetching} onRefresh={() => void plans.refetch()}>
      <View style={styles.tabs} accessibilityRole="tablist">
        {TABS.map((x) => (
          <Pressable
            key={x}
            accessibilityRole="tab"
            accessibilityState={{ selected: x === tab }}
            onPress={() => setTab(x)}
            style={[styles.tab, x === tab && styles.tabOn]}
          >
            <Text variant="smallStrong" tone={x === tab ? 'signal' : 'muted'}>
              {t(`plans.${x}`)}
            </Text>
          </Pressable>
        ))}
      </View>
      {plans.isPending ? (
        <CardSkeletons />
      ) : plans.isLoadingError ? (
        <ErrorState onRetry={() => void plans.refetch()} />
      ) : plans.data.length === 0 ? (
        <EmptyCard message={empty}>
          <Button
            tone="secondary"
            label={tab === 'hosting' ? t('create.title') : t('home.explore')}
            onPress={() => router.navigate(tab === 'hosting' ? '/create' : '/explore')}
          />
        </EmptyCard>
      ) : (
        <EventList events={plans.data} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // The chosen tab is orange with a line under it, like the web's header.
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.border },
  tab: {
    flex: 1,
    minHeight: 48,
    marginBottom: -1,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
  },
  tabOn: { borderBottomColor: colors.signalLine },
});
