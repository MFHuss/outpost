import { CreditCard } from 'phosphor-react-native';
import { lazy, Suspense, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { errorKey } from '@/lib/api';
import type { CardMode } from '@/lib/paid-state';
import { FAKE_CARDS, useCardActions, type FakeCard } from '@/lib/payments';
import { confirmCard } from '@/lib/stripe';
import { colors, radius, space } from '@/lib/theme';
import { Button } from './button';
import { ErrorBoundary } from './error-boundary';
import { Notice } from './notice';
import { OptionRow } from './option-row';
import { Text } from './text';

export type SavedCard = Schemas['CardDto'];

// The native module is only loaded when a Stripe card field is on screen.
const StripeCardField = lazy(() => import('./stripe-card-field'));

const BRANDS: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
};

export function cardLabel(card: Pick<SavedCard, 'brand' | 'last4'>) {
  const brand = BRANDS[card.brand] ?? card.brand.charAt(0).toUpperCase() + card.brand.slice(1);
  return t('pay.cardLabel', { brand, last4: card.last4 });
}

export function cardExpiry(card: Pick<SavedCard, 'expMonth' | 'expYear'>) {
  return t('pay.expires', {
    month: String(card.expMonth).padStart(2, '0'),
    year: String(card.expYear).slice(-2),
  });
}

/** The card's face in a list: brand, last four, expiry. */
export function CardLine({ card }: { card: SavedCard }) {
  return (
    <View
      style={styles.line}
      accessible
      accessibilityLabel={`${cardLabel(card)}. ${cardExpiry(card)}`}
    >
      <CreditCard size={26} color={colors.textMuted} />
      <View style={styles.flex}>
        <Text variant="bodyStrong">{cardLabel(card)}</Text>
        <Text variant="small" tone="muted">
          {cardExpiry(card)}
        </Text>
      </View>
    </View>
  );
}

/**
 * Saves a new card (screens 4.2, 4.7 and 9.4). With Stripe, the number goes
 * straight from Stripe's own field to Stripe; Outpost only sees the result.
 * The SetupIntent comes from the API, the same two calls as the web's card form.
 */
export function CardEntry({
  mode,
  onSaved,
  onCancel,
}: {
  mode: Exclude<CardMode, { kind: 'off' }>;
  onSaved: (cardId?: string) => void;
  onCancel?: () => void;
}) {
  const { startSetup, fakeConfirm, save } = useCardActions();
  const [fakeCard, setFakeCard] = useState<FakeCard>('visa');
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      const setup = await startSetup.mutateAsync();
      if (setup.provider !== mode.kind) {
        // The API and this build disagree about the provider; saving would only fail later.
        setError(t('errors.generic'));
        return;
      }
      if (mode.kind === 'stripe') {
        const failed = await confirmCard(mode.publishableKey, setup.clientSecret);
        if (failed) {
          setError(failed);
          return;
        }
      } else {
        await fakeConfirm.mutateAsync({ setupIntentId: setup.setupIntentId, card: fakeCard });
      }
      const saved = await save.mutateAsync(setup.setupIntentId);
      onSaved(saved.id);
    } catch (e) {
      setError(tDynamic(errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.box} accessibilityLabel={t('pay.addCard')}>
      <Notice tone="danger" message={error} />
      {mode.kind === 'stripe' ? (
        <View style={styles.gap}>
          <Text variant="smallStrong">{t('pay.cardDetails')}</Text>
          <ErrorBoundary where="Card field">
            <Suspense fallback={<ActivityIndicator color={colors.text} />}>
              <StripeCardField publishableKey={mode.publishableKey} onComplete={setComplete} />
            </Suspense>
          </ErrorBoundary>
        </View>
      ) : (
        <View accessibilityRole="radiogroup" style={styles.gap}>
          <Text variant="smallStrong">{t('pay.testCardLabel')}</Text>
          {FAKE_CARDS.map((c) => (
            <OptionRow
              key={c}
              label={tDynamic(`pay.testCard_${c}`)}
              selected={fakeCard === c}
              onPress={() => setFakeCard(c)}
            />
          ))}
        </View>
      )}
      <View style={styles.row}>
        <Button
          tone="secondary"
          label={busy ? t('pay.cardSaving') : t('pay.saveCard')}
          loading={busy}
          disabled={mode.kind === 'stripe' && !complete}
          onPress={() => void submit()}
        />
        {onCancel && <Button tone="quiet" label={t('common.cancel')} onPress={onCancel} />}
      </View>
    </View>
  );
}

/** A saved card to pay with, or a new one (4.2 and 4.7). */
export function CardPicker({
  cards,
  mode,
  value,
  onChange,
}: {
  cards: SavedCard[];
  mode: CardMode;
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  const [adding, setAdding] = useState(cards.length === 0);
  return (
    <View style={styles.gap}>
      {cards.length > 0 && (
        <View accessibilityRole="radiogroup" style={styles.gap}>
          <Text variant="smallStrong">{t('pay.payWith')}</Text>
          {cards.map((c) => (
            <OptionRow
              key={c.id}
              label={cardLabel(c)}
              help={cardExpiry(c)}
              selected={value === c.id}
              onPress={() => onChange(c.id)}
            />
          ))}
        </View>
      )}
      {mode.kind === 'off' ? (
        <Text variant="small" tone="muted">
          {t('pay.paymentsOff')}
        </Text>
      ) : adding ? (
        <CardEntry
          mode={mode}
          onSaved={(id) => {
            setAdding(false);
            if (id) onChange(id);
          }}
          onCancel={cards.length ? () => setAdding(false) : undefined}
        />
      ) : (
        <Button tone="quiet" flush label={t('pay.addCard')} onPress={() => setAdding(true)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  flex: { flex: 1 },
  gap: { gap: space[2] },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
  box: {
    gap: space[3],
    padding: space[4],
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
});
