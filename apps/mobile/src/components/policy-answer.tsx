import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { statementKey, type PolicyAsk } from '@/lib/policies';
import { useAcceptPolicies } from '@/lib/policies-api';
import { space } from '@/lib/theme';
import { Button } from './button';
import { ErrorNotice } from './notice';
import { PolicyLinks } from './policy-links';
import { Text } from './text';

/** The versions to answer about, "I agree", and (on the question, not in Settings) "Not now". */
export function PolicyAnswer({ asks, onNotNow }: { asks: PolicyAsk[]; onNotNow?: () => void }) {
  const accept = useAcceptPolicies();
  return (
    <View style={styles.wrap}>
      <PolicyLinks asks={asks} />
      <ErrorNotice error={accept.error} />
      <Text>{t(statementKey(asks))}</Text>
      <Button
        size="lg"
        block
        label={t('policies.agree')}
        loading={accept.isPending}
        onPress={() => accept.mutate(asks)}
      />
      {onNotNow && (
        <>
          <Button
            tone="secondary"
            size="lg"
            block
            label={t('policies.notNow')}
            disabled={accept.isPending}
            onPress={onNotNow}
          />
          <Text variant="small" tone="muted">
            {t('policies.notNowHelp')}
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { gap: space[4] } });
