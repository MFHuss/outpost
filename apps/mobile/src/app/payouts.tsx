import { Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { StyleSheet, View } from 'react-native';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text, type TextTone } from '@/components/text';
import { errorKey } from '@/lib/api';
import { config as appConfig } from '@/lib/config';
import { shortDateTime } from '@/lib/format';
import { money } from '@/lib/money';
import {
  usePaymentsConfig,
  usePayoutAccount,
  usePayouts,
  useRefreshPayoutAccount,
} from '@/lib/payments';
import { colors, space } from '@/lib/theme';

const STATUS_TONE: Record<string, TextTone> = {
  pending: 'default',
  paid: 'success',
  failed: 'danger',
  reversed: 'muted',
};

/**
 * Screen 9.6, read only. Stripe's onboarding stays on the web, so the setup
 * button opens the web page (which asks for sign-in again, ADR 0016: the web
 * keeps its own session). The status and history are the API's, as the web shows them.
 */
export default function Payouts() {
  const cfg = usePaymentsConfig();
  const enabled = !!cfg.data?.enabled;
  const account = usePayoutAccount(enabled);
  const payouts = usePayouts(enabled);
  const refresh = useRefreshPayoutAccount();
  const webPage = `${appConfig.webUrl.replace(/\/+$/, '')}/you/settings/payouts`;

  const body = () => {
    if (cfg.isPending) return <CardSkeletons count={1} />;
    if (cfg.isError) return <ErrorState onRetry={() => void cfg.refetch()} />;
    if (!enabled) return <Text tone="muted">{t('pay.paymentsOff')}</Text>;
    if (account.isPending || payouts.isPending) return <CardSkeletons count={1} />;
    if (account.isError || payouts.isError || !account.data || !payouts.data) {
      return (
        <ErrorState
          onRetry={() => {
            void account.refetch();
            void payouts.refetch();
          }}
        />
      );
    }
    const a = account.data;
    return (
      <>
        <Card>
          {a.status === 'active' ? (
            <>
              <Text variant="heading" tone="success">
                {t('pay.payoutsActive')}
              </Text>
              <Text variant="small" tone="muted">
                {a.trusted
                  ? t('pay.payoutsTrusted', {
                      share: Math.round(a.early.shareBps / 100),
                      cap: money(a.early.capCents),
                    })
                  : t('pay.payoutsNotTrusted', { min: a.early.minEvents })}
              </Text>
            </>
          ) : (
            <>
              <Text>{a.status === 'none' ? t('pay.payoutsNone') : t('pay.payoutsRestricted')}</Text>
              <Notice
                tone="danger"
                message={refresh.error ? tDynamic(errorKey(refresh.error)) : null}
              />
              <View style={styles.row}>
                <Button
                  label={a.status === 'none' ? t('pay.payoutsStart') : t('pay.payoutsContinue')}
                  onPress={() => void WebBrowser.openBrowserAsync(webPage)}
                />
                {a.status !== 'none' && (
                  <Button
                    tone="quiet"
                    label={t('pay.checkAgain')}
                    loading={refresh.isPending}
                    onPress={() => refresh.mutate()}
                  />
                )}
              </View>
            </>
          )}
        </Card>
        <Card title={t('pay.payoutsHistory')}>
          {payouts.data.length === 0 ? (
            <Text tone="muted">{t('pay.payoutsHistoryEmpty')}</Text>
          ) : (
            payouts.data.map((p) => (
              <View key={p.id} style={styles.item}>
                <View style={styles.flex}>
                  <Text variant="bodyStrong">{p.event.title}</Text>
                  <Text variant="small" tone="muted">
                    {tDynamic(`pay.payoutPart_${p.part}`)} · {shortDateTime(p.createdAt)}
                  </Text>
                </View>
                <View style={styles.amount}>
                  <Text variant="bodyStrong">
                    {money(p.amountCents - p.reversedCents, p.currency)}
                  </Text>
                  <Text variant="small" tone={STATUS_TONE[p.status] ?? 'default'}>
                    {tDynamic(`pay.payoutStatus_${p.status}`)}
                  </Text>
                </View>
              </View>
            ))
          )}
        </Card>
      </>
    );
  };

  return (
    <Screen
      edges={['bottom']}
      refreshing={account.isRefetching}
      onRefresh={() => {
        void cfg.refetch();
        void account.refetch();
        void payouts.refetch();
      }}
    >
      <Stack.Screen options={{ title: t('pay.payoutsTitle') }} />
      <Text variant="title">{t('pay.payoutsTitle')}</Text>
      {body()}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
  item: {
    flexDirection: 'row',
    gap: space[3],
    paddingBottom: space[3],
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  flex: { flex: 1 },
  amount: { alignItems: 'flex-end' },
});
