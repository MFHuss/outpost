import { StyleSheet, View } from 'react-native';
import { t } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { policiesKey, policyTitle, waitingPolicies } from '@/lib/policies';
import { usePolicyRecord } from '@/lib/policies-api';
import { useMe } from '@/lib/queries';
import { space } from '@/lib/theme';
import { PolicyAnswer } from './policy-answer';
import { Text } from './text';

/** For Settings: what still waits, and what was agreed to and when. Nothing until something is published. */
export function PolicyRecord() {
  const { data: me } = useMe();
  const published = !!me?.policies.length;
  const { data: record } = usePolicyRecord(published);
  if (!published) return null;
  const asks = waitingPolicies(me);
  const history = record?.history ?? [];
  return (
    <View style={styles.wrap}>
      {asks.length > 0 && (
        <>
          <Text variant="heading">{t('policies.waitingTitle')}</Text>
          <PolicyAnswer asks={asks} />
        </>
      )}
      {history.length > 0 && (
        <>
          <Text variant="heading">{t('policies.recordTitle')}</Text>
          {history.map((h) => (
            <Text key={policiesKey([h])} variant="small">
              {t('policies.recordRow', {
                document: t(policyTitle(h)),
                version: h.version,
                date: formatInZone(h.acceptedAt, 'America/Edmonton', {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                }),
              })}
            </Text>
          ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { gap: space[3] } });
