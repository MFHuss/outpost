import { CheckCircle, Hourglass, WarningCircle } from 'phosphor-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { errorKey } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { money } from '@/lib/money';
import {
  canGiveUp,
  cancelCopy,
  feePaidEarlier,
  goingLine,
  joinAmountCents,
  historyLines,
  paidKind,
  refundLines,
} from '@/lib/paid-state';
import {
  useCancelPreview,
  useCardMode,
  useCards,
  useMyPayment,
  usePaidActions,
} from '@/lib/payments';
import { authenticate } from '@/lib/stripe';
import { colors, handRadius, space } from '@/lib/theme';
import { Button } from './button';
import { CardPicker } from './card-entry';
import { Notice } from './notice';
import { useTearOff } from './spots-bar';
import { CardSkeletons, ErrorState } from './states';
import { Text } from './text';

type Detail = Schemas['EventDetailDto'];
type Price = Schemas['PriceDto'];
type Mine = Schemas['MyPaymentDto'];
type Action = NonNullable<Mine['action']>;

/** The price block (4.2): one all-in price, exactly as the API returned it. Nothing is added later. */
export function PriceBlock({
  price,
  minSpots,
  amountCents,
  feePaid,
}: {
  price: Price;
  minSpots?: number;
  /** What joining charges now (the API's joinPriceCents); the all-in price when absent. */
  amountCents?: number;
  /** The Outpost fee was paid on an earlier try, so only the host's price is charged. */
  feePaid?: boolean;
}) {
  return (
    <View style={styles.gap}>
      <Text variant="title">
        {t('pay.allIn', { amount: money(amountCents ?? price.allInCents, price.currency) })}
      </Text>
      {minSpots !== undefined && (
        <Text variant="small" tone="muted">
          {feePaid
            ? t('pay.feePaidEarlier', { price: money(price.priceCents, price.currency) })
            : t('pay.breakdown', {
                price: money(price.priceCents, price.currency),
                fee: money(price.serviceFeeCents, price.currency),
              })}
        </Text>
      )}
      <Text variant="smallStrong">{t('pay.noChargeUnless')}</Text>
      {minSpots !== undefined && price.goNoGoAt && (
        <Text variant="small" tone="muted">
          {t('pay.happensIf', { min: minSpots, when: shortDateTime(price.goNoGoAt) })}
        </Text>
      )}
      {minSpots !== undefined && (
        <Text variant="small" tone="muted">
          {t('pay.policyLabel')}: {tDynamic(`pay.policy_${price.refundPolicy}`)}
        </Text>
      )}
    </View>
  );
}

function Status({ tone, children }: { tone: 'ok' | 'wait' | 'warn'; children: string }) {
  const Icon = tone === 'ok' ? CheckCircle : tone === 'wait' ? Hourglass : WarningCircle;
  const color = tone === 'ok' ? colors.success : tone === 'warn' ? colors.danger : colors.text;
  return (
    <View style={styles.status} accessibilityRole="text" accessibilityLiveRegion="polite">
      <Icon size={24} weight="fill" color={color} />
      <Text variant="bodyStrong" style={styles.flex}>
        {children}
      </Text>
    </View>
  );
}

/**
 * The commit, fix, verify, waitlist and leave states for a paid event, for a
 * signed-in guest (web screens 4.2 and 4.6 to 4.9). Every amount, card and state
 * comes from the API; while it loads or fails the panel says so.
 */
export function PaidPanel({
  event,
  joinable,
  invite,
}: {
  event: Detail;
  joinable: boolean;
  invite?: string;
}) {
  const price = event.price!;
  const config = useCardMode();
  const configured = !!config.query.data?.enabled && config.query.data.provider !== 'none';
  const mineQuery = useMyPayment(event.id, configured);
  const mine = mineQuery.data;
  const cardsQuery = useCards(configured);
  const preview = useCancelPreview(event.id, configured && mine?.status === 'going');
  const actions = usePaidActions(event.id, event.slug);
  const { setTearing } = useTearOff();

  const [card, setCard] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mode = config.mode;

  useEffect(() => setTearing(busy && mine?.status === 'none'), [busy, mine?.status, setTearing]);

  if (config.query.isPending) return <CardSkeletons count={1} />;
  if (config.query.isError) return <ErrorState onRetry={() => void config.query.refetch()} />;
  if (!configured) return <Text tone="muted">{t('pay.paymentsOff')}</Text>;
  if (mineQuery.isPending || cardsQuery.isPending) return <CardSkeletons count={1} />;
  if (mineQuery.isError || cardsQuery.isError || !mine || !cardsQuery.data || !mode) {
    return (
      <ErrorState
        onRetry={() => {
          void mineQuery.refetch();
          void cardsQuery.refetch();
        }}
      />
    );
  }

  const cards = cardsQuery.data;
  const defaultCard = cards.find((c) => c.isDefault)?.id ?? cards[0]?.id;
  const chosen = card ?? mine.paymentMethodId ?? defaultCard;
  const amountCents = joinAmountCents(mine, price);
  const amount = money(amountCents, price.currency);
  // The API is on Stripe but this build has no publishable key: no card can be taken or checked.
  const cannotPay = mode.kind === 'off';
  const kind = paidKind({ eventStatus: event.status, joinable, mine });

  /** Finishes 3-D Secure, or its test stand-in, then has the API read the outcome again. */
  async function finish(action: Action): Promise<string | undefined> {
    if (mode?.kind === 'stripe') {
      const failed = await authenticate(mode.publishableKey, action.clientSecret);
      if (failed) return failed;
      await actions.readOutcome.mutateAsync(action.paymentId);
    } else if (mode?.kind === 'fake') {
      // Only when the API says the provider is the fake; Stripe refuses these endpoints.
      await actions.fakeComplete.mutateAsync(action.paymentId);
    } else {
      return t('pay.paymentsOff');
    }
    return undefined;
  }

  async function run(fn: () => Promise<{ action?: Action }>) {
    setError(null);
    setBusy(true);
    try {
      const res = await fn();
      if (res.action) {
        const failed = await finish(res.action);
        if (failed) setError(failed);
      }
    } catch (e) {
      setError(tDynamic(errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  const picker = (
    <CardPicker cards={cards} mode={mode} value={chosen} onChange={(id) => setCard(id)} />
  );
  const giveUp = canGiveUp({ eventStatus: event.status, joinable }) && (
    <GiveUp
      preview={preview.data ?? null}
      refetchPreview={async () => !(await preview.refetch()).isError}
      busy={busy}
      error={error}
      onConfirm={() => run(() => actions.giveUp.mutateAsync())}
    />
  );
  const refunds = <RefundLines mine={mine} />;

  switch (kind) {
    case 'notHappening':
      return <Status tone="wait">{t('pay.notHappening')}</Status>;
    case 'verify': {
      const action = mine.action!;
      return (
        <View style={styles.block}>
          <Status tone="warn">{t('pay.verifyTitle')}</Status>
          <Notice tone="danger" message={error} />
          {cannotPay ? (
            <Text variant="small" tone="muted">
              {t('pay.paymentsOff')}
            </Text>
          ) : (
            <Button
              size="lg"
              block
              loading={busy}
              label={mode.kind === 'fake' ? t('pay.verifyTest') : t('pay.verifyButton')}
              onPress={() => void run(async () => ({ action }))}
            />
          )}
          {giveUp}
        </View>
      );
    }
    case 'holdFailed':
      return (
        <View style={styles.block}>
          <Status tone="warn">
            {t('pay.holdFailed', {
              deadline: mine.holdFixBy ? shortDateTime(mine.holdFixBy) : '',
            })}
          </Status>
          <Text variant="bodyStrong">{t('pay.fixTitle')}</Text>
          <Text variant="small" tone="muted">
            {t('pay.fixBody')}
          </Text>
          <Notice tone="danger" message={error} />
          {cannotPay ? (
            <Text variant="small" tone="muted">
              {t('pay.paymentsOff')}
            </Text>
          ) : (
            <>
              {picker}
              <Button
                size="lg"
                block
                loading={busy}
                disabled={!chosen}
                label={t('pay.fixTry')}
                onPress={() => void run(() => actions.fix.mutateAsync(chosen!))}
              />
            </>
          )}
          {giveUp}
        </View>
      );
    case 'going': {
      const line = goingLine(mine);
      return (
        <View style={styles.block}>
          <View style={styles.row}>
            <CheckCircle size={26} weight="fill" color={colors.success} />
            <Text variant="heading" tone="success">
              {t('event.youreIn')}
            </Text>
          </View>
          <Text variant="small">
            {line === 'captured' || line === 'held'
              ? t(line === 'captured' ? 'pay.state_captured' : 'pay.state_held', { amount })
              : line === 'hold_pending'
                ? t('pay.state_hold_pending')
                : t('pay.state_committed')}
          </Text>
          {refunds}
          {giveUp}
        </View>
      );
    }
    case 'offer':
      return (
        <View style={styles.block}>
          <Status tone="ok">
            {t('pay.offerTitle', { time: shortDateTime(mine.offerExpiresAt!) })}
          </Status>
          {event.status === 'confirmed' && (
            <Text variant="small">{t('pay.offerChargeNow', { amount })}</Text>
          )}
          <Notice tone="danger" message={error} />
          {cannotPay ? (
            <Text variant="small" tone="muted">
              {t('pay.paymentsOff')}
            </Text>
          ) : (
            <>
              {picker}
              <Button
                size="lg"
                block
                loading={busy}
                disabled={!chosen}
                label={t('pay.takeSpot')}
                onPress={() =>
                  void run(() => actions.commit.mutateAsync({ paymentMethodId: chosen, invite }))
                }
              />
            </>
          )}
          <Button
            tone="quiet"
            label={t('pay.passOffer')}
            disabled={busy}
            onPress={() => void run(() => actions.giveUp.mutateAsync())}
          />
        </View>
      );
    case 'waitlisted':
      return (
        <View style={styles.block}>
          <Status tone="wait">{t('pay.onWaitlist')}</Status>
          {mine.waitlistPosition ? (
            <Text variant="small" tone="muted">
              {t('pay.onWaitlistBody', { position: mine.waitlistPosition })}
            </Text>
          ) : null}
          <Notice tone="danger" message={error} />
          <Button
            tone="quiet"
            label={t('pay.leaveWaitlist')}
            disabled={busy}
            onPress={() => void run(() => actions.giveUp.mutateAsync())}
          />
        </View>
      );
    case 'history':
    case 'commit': {
      const h = historyLines(mine);
      const history =
        h.released || h.captureFailed || h.refund || h.refunded ? (
          <View style={styles.gap}>
            {h.released && <Text variant="small">{t('pay.state_released')}</Text>}
            {h.captureFailed && <Text variant="small">{t('pay.state_capture_failed')}</Text>}
            {refunds}
          </View>
        ) : null;
      if (kind === 'history') return history;
      const full = event.spots.taken >= event.spots.max;
      return (
        <View style={styles.block}>
          {history}
          <PriceBlock
            price={price}
            minSpots={event.spots.min}
            amountCents={amountCents}
            feePaid={feePaidEarlier(mine, price)}
          />
          <Notice tone="danger" message={error} />
          {cannotPay ? (
            <Text variant="small" tone="muted">
              {t('pay.paymentsOff')}
            </Text>
          ) : (
            <>
              {picker}
              <Button
                size="lg"
                block
                loading={busy}
                disabled={!chosen}
                label={full ? t('pay.joinWaitlist') : t('pay.commitPaid', { amount })}
                onPress={() =>
                  void run(() => actions.commit.mutateAsync({ paymentMethodId: chosen, invite }))
                }
              />
            </>
          )}
        </View>
      );
    }
  }
}

function RefundLines({ mine }: { mine: Mine }) {
  const r = refundLines(mine);
  return (
    <>
      {r.refund && (
        <Text variant="small">
          {r.refund === 'pending'
            ? t('pay.refundPending', { amount: money(mine.refundPendingCents) })
            : t('pay.refundWaiting')}
        </Text>
      )}
      {r.refunded && (
        <Text variant="small">{t('pay.refunded', { amount: money(mine.refundedCents) })}</Text>
      )}
    </>
  );
}

/** Screen 4.9: what giving up the spot gives back, before confirming. */
function GiveUp({
  preview,
  refetchPreview,
  busy,
  error,
  onConfirm,
}: {
  preview: Schemas['CancelPreviewDto'] | null;
  /** Fetches the preview again; resolves true when it worked. */
  refetchPreview: () => Promise<boolean>;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
}) {
  // Opening the sheet fetches the preview again, so the refund shown is not an old one; the
  // confirm button waits for it.
  const [asking, setAsking] = useState(false);
  const [fresh, setFresh] = useState<'loading' | 'ready' | 'failed'>('loading');
  const loading = fresh === 'loading';
  const failed = fresh === 'failed';
  function open() {
    setFresh('loading');
    setAsking(true);
    void refetchPreview().then(
      (ok) => setFresh(ok ? 'ready' : 'failed'),
      () => setFresh('failed'),
    );
  }
  if (!asking) return <Button tone="quiet" label={t('event.leave')} onPress={open} />;
  const copy = cancelCopy(preview);
  return (
    <View style={styles.sheet} accessibilityLabel={t('pay.cancelTitle')}>
      <Text variant="bodyStrong">{t('pay.cancelTitle')}</Text>
      {loading ? (
        <CardSkeletons count={1} />
      ) : failed ? (
        <Notice tone="danger" message={t('errors.generic')} />
      ) : copy.kind === 'free' || !preview ? (
        <Text variant="small">{t('pay.cancelFree')}</Text>
      ) : (
        <>
          <Text variant="small">
            {copy.kind === 'refund'
              ? t('pay.cancelRefund', {
                  paid: money(preview.paidCents),
                  refund: money(preview.refundCents),
                })
              : t('pay.cancelNoRefund', { paid: money(preview.paidCents) })}
          </Text>
          {copy.refill && preview.waitEndsAt && (
            <Text variant="small" tone="muted">
              {t('pay.cancelRefill', {
                when: shortDateTime(preview.waitEndsAt),
                refill: money(preview.ifRefilledCents),
              })}
            </Text>
          )}
        </>
      )}
      <Notice tone="danger" message={error} />
      <View style={styles.row}>
        <Button
          tone="secondary"
          label={t('pay.cancelYes')}
          loading={busy}
          disabled={loading || failed}
          onPress={onConfirm}
        />
        <Button tone="quiet" label={t('pay.keepSpot')} onPress={() => setAsking(false)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[4] },
  gap: { gap: space[1] },
  flex: { flex: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
  status: { flexDirection: 'row', alignItems: 'flex-start', gap: space[2] },
  sheet: { gap: space[3], padding: space[4], ...handRadius, backgroundColor: colors.surfaceMuted },
});
