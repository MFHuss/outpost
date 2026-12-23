import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { CardEntry, cardLabel, CardLine } from '@/components/card-entry';
import { ConfirmButton } from '@/components/confirm-button';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { CardSkeletons, ErrorState } from '@/components/states';
import { Text } from '@/components/text';
import { errorKey } from '@/lib/api';
import { refused, showsLoadError } from '@/lib/query-state';
import { useCardActions, useCardMode, useCards } from '@/lib/payments';
import { colors, space } from '@/lib/theme';

/** Screen 9.4: saved cards. Mirrors the web's payment methods page. */
export default function PaymentMethods() {
  const { query: config, mode } = useCardMode();
  const cards = useCards();
  const { makeDefault, remove } = useCardActions();
  const [adding, setAdding] = useState(false);
  const failure = makeDefault.error ?? remove.error;

  return (
    <Screen
      edges={['bottom']}
      refreshing={cards.isRefetching}
      onRefresh={() => {
        void cards.refetch();
        void config.refetch();
      }}
    >
      <Stack.Screen options={{ title: t('pay.methodsTitle') }} />
      <Text variant="title">{t('pay.methodsTitle')}</Text>
      {config.isPending || cards.isPending ? (
        <CardSkeletons count={1} />
      ) : showsLoadError(config, refused(config.error)) ||
        showsLoadError(cards, refused(cards.error)) ||
        !config.data ||
        !cards.data ||
        !mode ? (
        <ErrorState
          onRetry={() => {
            void config.refetch();
            void cards.refetch();
          }}
        />
      ) : !config.data?.enabled || config.data.provider === 'none' ? (
        <Text tone="muted">{t('pay.paymentsOff')}</Text>
      ) : (
        <Card body={t('pay.methodsHelp')}>
          <Notice tone="danger" message={failure ? tDynamic(errorKey(failure)) : null} />
          {cards.data.length === 0 ? (
            <Text tone="muted">{t('pay.methodsEmpty')}</Text>
          ) : (
            cards.data.map((card) => (
              <View key={card.id} style={styles.item}>
                <CardLine card={card} />
                <View style={styles.row}>
                  {card.isDefault ? (
                    <Text variant="smallStrong">{t('pay.defaultCard')}</Text>
                  ) : (
                    <Button
                      tone="quiet"
                      label={t('pay.makeDefault')}
                      accessibilityLabel={t('pay.makeDefaultNamed', { card: cardLabel(card) })}
                      loading={makeDefault.isPending && makeDefault.variables === card.id}
                      onPress={() => makeDefault.mutate(card.id)}
                    />
                  )}
                  <ConfirmButton
                    tone="quiet"
                    label={t('pay.removeCard')}
                    accessibilityLabel={t('pay.removeCardNamed', { card: cardLabel(card) })}
                    question={t('pay.removeConfirmNamed', { card: cardLabel(card) })}
                    confirmLabel={t('pay.removeCard')}
                    loading={remove.isPending && remove.variables === card.id}
                    onConfirm={() => remove.mutate(card.id)}
                  />
                </View>
              </View>
            ))
          )}
          {mode.kind === 'off' ? (
            // Payments are on at the API but this build has no Stripe key to take a card with.
            <Text variant="small" tone="muted">
              {t('pay.paymentsOff')}
            </Text>
          ) : adding ? (
            <CardEntry
              mode={mode}
              onSaved={() => setAdding(false)}
              onCancel={() => setAdding(false)}
            />
          ) : (
            <Button tone="secondary" label={t('pay.addCard')} onPress={() => setAdding(true)} />
          )}
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: {
    gap: space[2],
    paddingBottom: space[3],
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
});
