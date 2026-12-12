'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Label, Radio, RadioGroup } from 'react-aria-components';
import { CheckCircle, Hourglass, WarningCircle } from '@phosphor-icons/react';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FormError } from '@/components/fields';
import {
  CardForm,
  CardLine,
  finishAction,
  type CardProvider,
  type SavedCard,
} from '@/components/payments/card-form';
import { useTearOff } from '@/components/spots-bar';
import { shortDateTime } from '@/lib/format';
import { money } from '@/lib/money';
import { commitPaid, fixCard, giveUpSpot, type CommitResult } from '../../pay-actions';

type Price = Schemas['PriceDto'];
type Mine = Schemas['MyPaymentDto'];
type Preview = Schemas['CancelPreviewDto'];

export interface PaidPanelProps {
  eventId: string;
  slug: string;
  invite?: string;
  eventStatus: string;
  joinable: boolean;
  full: boolean;
  minSpots: number;
  price: Price;
  mine: Mine;
  cards: SavedCard[];
  provider: CardProvider;
  preview: Preview | null;
}

/** A saved card to pay with, or a new one (4.2 and 4.7). */
function CardPicker({
  cards,
  provider,
  value,
  onChange,
}: {
  cards: SavedCard[];
  provider: CardProvider;
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  const [adding, setAdding] = useState(cards.length === 0);
  const router = useRouter();
  return (
    <div className="flex flex-col gap-3">
      {cards.length > 0 && (
        <RadioGroup value={value ?? null} onChange={onChange} className="flex flex-col gap-2">
          <Label className="text-sm font-semibold text-text">{t('pay.payWith')}</Label>
          {cards.map((c) => (
            <Radio
              key={c.id}
              value={c.id}
              className="flex min-h-14 cursor-pointer items-center rounded-md border-2 border-border bg-surface px-4 outline-none data-[selected]:border-accent data-[focus-visible]:outline-3 data-[focus-visible]:outline-info"
            >
              <CardLine card={c} />
            </Radio>
          ))}
        </RadioGroup>
      )}
      {adding ? (
        <CardForm
          provider={provider}
          onSaved={(id) => {
            setAdding(false);
            if (id) onChange(id);
            router.refresh();
          }}
          onCancel={cards.length ? () => setAdding(false) : undefined}
        />
      ) : (
        <Button tone="quiet" className="self-start px-0" onPress={() => setAdding(true)}>
          {t('pay.addCard')}
        </Button>
      )}
    </div>
  );
}

function Status({ tone, children }: { tone: 'ok' | 'wait' | 'warn'; children: React.ReactNode }) {
  const Icon = tone === 'ok' ? CheckCircle : tone === 'wait' ? Hourglass : WarningCircle;
  const color = tone === 'ok' ? 'text-success' : tone === 'warn' ? 'text-danger' : 'text-text';
  return (
    <p role="status" className={`flex items-start gap-2 text-base font-semibold ${color}`}>
      <Icon aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** Runs a payment action, then 3-D Secure if the bank asks for it. */
function usePay(provider: CardProvider, slug: string) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const router = useRouter();
  const run = (fn: () => Promise<CommitResult>) =>
    start(async () => {
      setError(undefined);
      const res = await fn();
      if (res.error) return setError(tDynamic(res.error));
      if (res.action) {
        const failed = await finishAction(provider, slug, res.action);
        if (failed) setError(failed);
      }
      router.refresh();
    });
  return { pending, error, run };
}

/** Screen 4.9: what giving up the spot gives back, before confirming. */
function CancelSpot({ props }: { props: PaidPanelProps }) {
  const [asking, setAsking] = useState(false);
  const { pending, error, run } = usePay(props.provider, props.slug);
  const p = props.preview;
  if (!asking) {
    return (
      <Button tone="quiet" className="self-start px-0" onPress={() => setAsking(true)}>
        {t('event.leave')}
      </Button>
    );
  }
  return (
    <div
      role="group"
      aria-label={t('pay.cancelTitle')}
      className="flex flex-col gap-3 rounded-md bg-surface-muted p-4"
    >
      <p className="font-body text-base font-bold text-text">{t('pay.cancelTitle')}</p>
      {!p || p.paidCents === 0 ? (
        <p className="text-sm text-text">{t('pay.cancelFree')}</p>
      ) : (
        <>
          <p className="text-sm text-text">
            {p.refundCents > 0
              ? t('pay.cancelRefund', { paid: money(p.paidCents), refund: money(p.refundCents) })
              : t('pay.cancelNoRefund', { paid: money(p.paidCents) })}
          </p>
          {p.waitsForRefill && p.waitEndsAt && (
            <p className="text-sm text-text-muted">
              {t('pay.cancelRefill', {
                when: shortDateTime(String(p.waitEndsAt)),
                refill: money(p.ifRefilledCents),
              })}
            </p>
          )}
        </>
      )}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button
          tone="secondary"
          isDisabled={pending}
          onPress={() => run(() => giveUpSpot({ eventId: props.eventId, slug: props.slug }))}
        >
          {t('pay.cancelYes')}
        </Button>
        <Button tone="quiet" onPress={() => setAsking(false)}>
          {t('pay.keepSpot')}
        </Button>
      </div>
    </div>
  );
}

/** The price block on the commit sheet (4.2): one all-in price, nothing added later. */
function PriceLines({ props }: { props: PaidPanelProps }) {
  const { price, mine } = props;
  // Rejoining after leaving: the fee paid the first time is not charged again (payments.md).
  const feePaid = mine.joinPriceCents < price.allInCents;
  return (
    <div className="flex flex-col gap-1">
      <p className="font-heading text-2xl font-bold text-text">
        {t('pay.allIn', { amount: money(mine.joinPriceCents, price.currency) })}
      </p>
      <p className="text-sm text-text-muted">
        {feePaid
          ? t('pay.feePaidEarlier', { price: money(price.priceCents, price.currency) })
          : t('pay.breakdown', {
              price: money(price.priceCents, price.currency),
              fee: money(price.serviceFeeCents, price.currency),
            })}
      </p>
      <p className="text-sm font-semibold text-text">{t('pay.noChargeUnless')}</p>
      {price.goNoGoAt && (
        <p className="text-sm text-text-muted">
          {t('pay.happensIf', { min: props.minSpots, when: shortDateTime(price.goNoGoAt) })}
        </p>
      )}
      <p className="text-sm text-text-muted">
        {t('pay.policyLabel')}: {tDynamic(`pay.policy_${price.refundPolicy}`)}
      </p>
    </div>
  );
}

/** Screens 4.2 and 4.6 to 4.9 for a paid event, in whatever state the person is in. */
export function PaidPanel(props: PaidPanelProps) {
  const { mine, price } = props;
  // Going: the price frozen at commit. Otherwise what joining would charge now.
  const amount = money(
    mine.status === 'going' ? (mine.amountCents ?? mine.joinPriceCents) : mine.joinPriceCents,
    price.currency,
  );
  const defaultCard = props.cards.find((c) => c.isDefault)?.id ?? props.cards[0]?.id;
  const [card, setCard] = useState<string | undefined>(mine.paymentMethodId ?? defaultCard);
  const { pending, error, run } = usePay(props.provider, props.slug);
  const ids = { eventId: props.eventId, slug: props.slug, invite: props.invite };
  const { setTearing } = useTearOff();
  useEffect(
    () => setTearing(pending && mine.status === 'none'),
    [pending, mine.status, setTearing],
  );

  // After go/no-go said no (4.6).
  if (props.eventStatus === 'not_happening') {
    return <Status tone="wait">{t('pay.notHappening')}</Status>;
  }

  const refundLines = (
    <>
      {mine.refundPendingCents > 0 && (
        <p className="text-sm text-text">
          {mine.refundedCents === 0 && mine.paymentState === 'refund_pending'
            ? t('pay.refundPending', { amount: money(mine.refundPendingCents) })
            : t('pay.refundWaiting')}
        </p>
      )}
      {mine.refundedCents > 0 && (
        <p className="text-sm text-text">
          {t('pay.refunded', { amount: money(mine.refundedCents) })}
        </p>
      )}
    </>
  );

  if (mine.status === 'going') {
    // 3-D Secure still to finish (4.2).
    if (mine.action) {
      const action = mine.action;
      return (
        <div className="flex flex-col gap-3">
          <Status tone="warn">{t('pay.verifyTitle')}</Status>
          <FormError message={error} />
          <Button
            size="lg"
            block
            isDisabled={pending}
            onPress={() => run(async () => ({ action }))}
          >
            {props.provider.provider === 'fake' ? t('pay.verifyTest') : t('pay.verifyButton')}
          </Button>
          <CancelSpot props={props} />
        </div>
      );
    }
    // A hold failed (4.7): another card within the window, or the spot goes.
    if (mine.paymentState === 'hold_failed') {
      return (
        <div className="flex flex-col gap-4">
          <Status tone="warn">
            {t('pay.holdFailed', {
              deadline: mine.holdFixBy ? shortDateTime(String(mine.holdFixBy)) : '',
            })}
          </Status>
          <p className="font-body text-base font-bold text-text">{t('pay.fixTitle')}</p>
          <p className="text-sm text-text-muted">{t('pay.fixBody')}</p>
          <FormError message={error} />
          <CardPicker
            cards={props.cards}
            provider={props.provider}
            value={card}
            onChange={setCard}
          />
          <Button
            size="lg"
            block
            isDisabled={pending || !card}
            onPress={() => run(() => fixCard(ids, card!))}
          >
            {t('pay.fixTry')}
          </Button>
          <CancelSpot props={props} />
        </div>
      );
    }
    const state = mine.paymentState ?? 'committed';
    const captured = ['captured', 'refund_pending', 'partially_refunded', 'refunded'].includes(
      state,
    );
    return (
      <div className="flex flex-col gap-3">
        <p className="flex items-center gap-2 text-lg font-bold text-success">
          <CheckCircle aria-hidden weight="fill" className="size-6" />
          {t('event.youreIn')}
        </p>
        <p className="text-sm text-text">
          {captured
            ? t('pay.state_captured', { amount })
            : state === 'held'
              ? t('pay.state_held', { amount })
              : state === 'hold_pending'
                ? t('pay.state_hold_pending')
                : t('pay.state_committed')}
        </p>
        {refundLines}
        {props.joinable || props.eventStatus === 'confirmed' ? <CancelSpot props={props} /> : null}
      </div>
    );
  }

  if (mine.status === 'waitlisted') {
    // A spot opened for me (4.8).
    if (mine.offerExpiresAt) {
      return (
        <div className="flex flex-col gap-3">
          <Status tone="ok">
            {t('pay.offerTitle', { time: shortDateTime(String(mine.offerExpiresAt)) })}
          </Status>
          {props.eventStatus === 'confirmed' && (
            <p className="text-sm text-text">{t('pay.offerChargeNow', { amount })}</p>
          )}
          <FormError message={error} />
          <CardPicker
            cards={props.cards}
            provider={props.provider}
            value={card}
            onChange={setCard}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="lg"
              isDisabled={pending || !card}
              onPress={() => run(() => commitPaid(ids, card))}
            >
              {t('pay.takeSpot')}
            </Button>
            <Button tone="quiet" isDisabled={pending} onPress={() => run(() => giveUpSpot(ids))}>
              {t('pay.passOffer')}
            </Button>
          </div>
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-3">
        <Status tone="wait">{t('pay.onWaitlist')}</Status>
        {mine.waitlistPosition && (
          <p className="text-sm text-text-muted">
            {t('pay.onWaitlistBody', { position: mine.waitlistPosition })}
          </p>
        )}
        <FormError message={error} />
        <Button
          tone="quiet"
          className="self-start px-0"
          isDisabled={pending}
          onPress={() => run(() => giveUpSpot(ids))}
        >
          {t('pay.leaveWaitlist')}
        </Button>
      </div>
    );
  }

  // Not in, or gave the spot up: what happened to the money, then the commit sheet (4.2).
  const history =
    mine.status === 'cancelled' && mine.paymentState ? (
      <div className="flex flex-col gap-1">
        {mine.paymentState === 'released' && (
          <p className="text-sm text-text">{t('pay.state_released')}</p>
        )}
        {mine.paymentState === 'capture_failed' && (
          <p className="text-sm text-text">{t('pay.state_capture_failed')}</p>
        )}
        {refundLines}
      </div>
    ) : null;
  if (!props.joinable) return history;

  return (
    <div className="flex flex-col gap-4">
      {history}
      <PriceLines props={props} />
      <FormError message={error} />
      <CardPicker cards={props.cards} provider={props.provider} value={card} onChange={setCard} />
      <Button
        size="lg"
        block
        isDisabled={pending || !card}
        onPress={() => run(() => commitPaid(ids, card))}
      >
        {props.full ? t('pay.joinWaitlist') : t('pay.commitPaid', { amount })}
      </Button>
    </div>
  );
}
