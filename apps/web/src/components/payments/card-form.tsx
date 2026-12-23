'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { Label, Radio, RadioGroup } from 'react-aria-components';
import { CreditCard } from '@phosphor-icons/react';
import { tokens } from '@outpost/design-tokens';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FormError } from '@/components/fields';
import {
  fakeCompleteAction,
  fakeConfirmSetup,
  refreshPayment,
  saveCard,
  startCardSetup,
  type FakeCard,
} from '@/app/(app)/pay-actions';
import { loadStripe, type StripeCardElement, type StripeJs } from './stripe-js';

const role = tokens.role as Record<string, string>;

/**
 * The card field always sits on its own light surface with dark text, in both
 * themes, using the light design tokens. Stripe's frame is out of reach of page
 * CSS, and a browser may paint a white backing behind it, so light text on the
 * dark theme's surface could be unreadable. UNVERIFIED: how Stripe's frame is
 * backed in dark mode (see docs/open-questions.md); this reads either way.
 */
export const cardSurface = role.surface!;

export function cardStyle() {
  return {
    base: {
      color: role.text!,
      iconColor: role['text-muted']!,
      fontSize: '16px',
      '::placeholder': { color: role['text-muted']! },
    },
    invalid: { color: role.danger!, iconColor: role.danger! },
  };
}

/** Which card provider the page is talking to, from GET /v1/payments/config. */
export interface CardProvider {
  provider: 'stripe' | 'fake';
  /** Needed for Stripe; never set for the fake. */
  publishableKey?: string;
}

export interface SavedCard {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  isDefault: boolean;
}

const FAKE_CARDS: FakeCard[] = [
  'visa',
  'declined',
  'insufficient_funds',
  'authentication_required',
];

const brandName = (brand: string) =>
  ({ visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express' })[brand] ??
  brand.charAt(0).toUpperCase() + brand.slice(1);

export function cardLabel(card: Pick<SavedCard, 'brand' | 'last4'>) {
  return t('pay.cardLabel', { brand: brandName(card.brand), last4: card.last4 });
}

/** The card's face in a list: brand, last four, expiry. */
export function CardLine({ card }: { card: SavedCard }) {
  return (
    <span className="flex items-center gap-3">
      <CreditCard aria-hidden className="size-6 shrink-0 text-text-muted" />
      <span className="flex flex-col">
        <span className="font-semibold text-text">{cardLabel(card)}</span>
        <span className="text-sm text-text-muted">
          {t('pay.expires', {
            month: String(card.expMonth).padStart(2, '0'),
            year: String(card.expYear).slice(-2),
          })}
        </span>
      </span>
    </span>
  );
}

/**
 * Saves a new card (screens 4.2, 4.7 and 9.4). With Stripe, the number goes
 * straight from Stripe's own field to Stripe; Outpost only sees the result.
 */
export function CardForm({
  provider,
  onSaved,
  onCancel,
}: {
  provider: CardProvider;
  onSaved: (cardId?: string, card?: SavedCard) => void;
  onCancel?: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const stripe = useRef<{ js: StripeJs; card: StripeCardElement }>(undefined);
  const [fakeCard, setFakeCard] = useState<FakeCard>('visa');
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const useStripe = provider.provider === 'stripe' && !!provider.publishableKey;

  useEffect(() => {
    if (!useStripe || !mountRef.current) return;
    let card: StripeCardElement | undefined;
    let gone = false;
    loadStripe(provider.publishableKey!)
      .then((js) => {
        if (gone || !mountRef.current) return;
        card = js.elements().create('card', { hidePostalCode: false, style: cardStyle() });
        card.mount(mountRef.current);
        card.on('change', (e) => setError(e.error?.message));
        stripe.current = { js, card };
      })
      .catch(() => setError(t('errors.generic')));
    return () => {
      gone = true;
      card?.destroy();
    };
  }, [useStripe, provider.publishableKey]);

  const submit = () =>
    start(async () => {
      setError(undefined);
      const setup = await startCardSetup();
      if ('error' in setup) return setError(tDynamic(setup.error));
      if (useStripe) {
        if (!stripe.current) return setError(t('errors.generic'));
        const res = await stripe.current.js.confirmCardSetup(setup.clientSecret, {
          payment_method: { card: stripe.current.card },
        });
        // Stripe's own message is already written for people.
        if (res.error) return setError(res.error.message ?? t('errors.generic'));
      } else {
        const res = await fakeConfirmSetup(setup.setupIntentId, fakeCard);
        if (res.error) return setError(tDynamic(res.error));
      }
      const saved = await saveCard(setup.setupIntentId);
      if (saved.error) return setError(tDynamic(saved.error));
      onSaved(saved.cardId, saved.card);
    });

  return (
    <div className="flex flex-col gap-3" role="group" aria-label={t('pay.addCard')}>
      <FormError message={error} />
      {useStripe ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-text">{t('pay.cardDetails')}</span>
          <div
            ref={mountRef}
            style={{ backgroundColor: cardSurface, colorScheme: 'light' }}
            className="min-h-12 rounded-md border-[1.5px] border-border-strong px-4 py-3.5"
          />
        </div>
      ) : (
        <RadioGroup
          value={fakeCard}
          onChange={(v) => setFakeCard(v as FakeCard)}
          className="flex flex-col gap-2"
        >
          <Label className="text-sm font-semibold text-text">{t('pay.testCardLabel')}</Label>
          {FAKE_CARDS.map((c) => (
            <Radio
              key={c}
              value={c}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border-[1.5px] border-border-strong bg-surface-raised px-4 text-sm text-text outline-none data-[selected]:border-accent data-[selected]:bg-accent-surface data-[focus-visible]:outline-solid data-[focus-visible]:outline-3 data-[focus-visible]:outline-info"
            >
              {tDynamic(`pay.testCard_${c}`)}
            </Radio>
          ))}
        </RadioGroup>
      )}
      <div className="flex flex-wrap gap-2">
        <Button tone="secondary" isDisabled={pending} onPress={submit}>
          {pending ? t('pay.cardSaving') : t('pay.saveCard')}
        </Button>
        {onCancel && (
          <Button tone="quiet" onPress={onCancel}>
            {t('common.cancel')}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Finishes 3-D Secure for a payment, then asks the API to read the outcome again. */
export async function finishAction(
  provider: CardProvider,
  slug: string,
  action: { paymentId: string; clientSecret: string },
): Promise<string | undefined> {
  if (provider.provider === 'stripe' && provider.publishableKey) {
    const js = await loadStripe(provider.publishableKey);
    const res = await js.confirmCardPayment(action.clientSecret);
    if (res.error) return res.error.message ?? t('errors.generic');
    const done = await refreshPayment(slug, action.paymentId);
    return done.error && tDynamic(done.error);
  }
  const done = await fakeCompleteAction(slug, action.paymentId);
  return done.error && tDynamic(done.error);
}
