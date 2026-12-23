import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useNavigation, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { CheckCircle, Hourglass, WarningCircle } from 'phosphor-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { confirmsJoin } from '@outpost/validation';
import { errorKey } from '@/lib/api';
import { setPendingPath } from '@/lib/auth';
import { config as appConfig } from '@/lib/config';
import { shortDateTime } from '@/lib/format';
import { money } from '@/lib/money';
import {
  afterLeave,
  canGiveUp,
  cancelCopy,
  changedNotice,
  chosenCard,
  commitView,
  chargedLine,
  goingLine,
  goNoGoNote,
  afterEventLines,
  historyLines,
  onboardingRequired,
  paidKind,
  previewState,
  refundLines,
  webEventUrl,
  type JoinChanged,
  type ShownJoin,
} from '@/lib/paid-state';
import {
  payKeys,
  useCancelPreview,
  useCardMode,
  useCards,
  useMyPayment,
  usePaidActions,
} from '@/lib/payments';
import { authenticate } from '@/lib/stripe';
import { colors, radius, space } from '@/lib/theme';
import { Button } from './button';
import { CardPicker } from './card-entry';
import type { StartRef } from './join-panel';
import { Notice } from './notice';
import { CardSkeletons, ErrorState } from './states';
import { Text } from './text';

type Detail = Schemas['EventDetailDto'];
type Price = Schemas['PriceDto'];
type Mine = Schemas['MyPaymentDto'];
type LeaveAnswer = Parameters<typeof afterLeave>[0];
type Action = NonNullable<Mine['action']>;

/**
 * What the price is made of and when it is charged, above the button (4.2). The all-in price, and
 * "You won't be charged unless it happens", are in the box right above the join section, and the
 * button has the exact amount: each is said once. Same lines as the web's price-lines.tsx.
 */
function PriceLines({
  price,
  minSpots,
  amountCents,
  feePaid,
  chargesNow,
  waitlist,
  startRef,
}: {
  price: Price;
  minSpots: number;
  /** What joining charges now (the API's joinPriceCents). */
  amountCents: number;
  /** The Outpost fee was paid on an earlier try, so only the host's price is charged. */
  feePaid: boolean;
  /** The event is confirmed, so joining charges the card straight away. */
  chargesNow: boolean;
  /** The event is full, so the button joins the waitlist and nothing is charged until an offer is taken. */
  waitlist: boolean;
  startRef?: StartRef;
}) {
  return (
    <View style={styles.gap}>
      <Text ref={startRef} variant="small" tone="muted">
        {feePaid
          ? t('pay.feePaidEarlier', { price: money(price.priceCents, price.currency) })
          : t('pay.breakdown', {
              price: money(price.priceCents, price.currency),
              fee: money(price.serviceFeeCents, price.currency),
            })}
      </Text>
      {chargesNow ? (
        <ChargeNow amountCents={amountCents} currency={price.currency} waitlist={waitlist} />
      ) : (
        price.goNoGoAt && (
          <Text variant="small" tone="muted">
            {t('pay.happensIf', { min: minSpots, when: shortDateTime(price.goNoGoAt) })}
          </Text>
        )
      )}
      <Text variant="small" tone="muted">
        {t('pay.policyLabel')}: {tDynamic(`pay.policy_${price.refundPolicy}`)}
      </Text>
      {chargesNow && !feePaid && (
        <Text variant="small" tone="muted">
          {t('pay.feeNotRefunded')}
        </Text>
      )}
    </View>
  );
}

/** On a confirmed event joining charges at once, or when an offer from the waitlist is taken. */
export function ChargeNow({
  amountCents,
  currency,
  waitlist,
}: {
  amountCents: number;
  currency: string;
  waitlist: boolean;
}) {
  return (
    <Text variant="smallStrong">
      {t(waitlist ? 'pay.waitlistChargeLater' : 'pay.chargedNow', {
        amount: money(amountCents, currency),
      })}
    </Text>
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
  startRef,
}: {
  event: Detail;
  joinable: boolean;
  invite?: string;
  startRef?: StartRef;
}) {
  const price = event.price!;
  const config = useCardMode();
  const configured = !!config.query.data?.enabled && config.query.data.provider !== 'none';
  const mineQuery = useMyPayment(event.id, configured);
  const mine = mineQuery.data;
  const cardsQuery = useCards(configured);
  const preview = useCancelPreview(event.id, configured && mine?.status === 'going');
  const actions = usePaidActions(event.id, event.slug);
  const router = useRouter();
  const navigation = useNavigation();
  const qc = useQueryClient();

  const [card, setCard] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<ReturnType<typeof changedNotice> | null>(null);
  const mode = config.mode;

  // Signed in but not through onboarding yet: the API refuses these requests until it is
  // done, so a retry never helps. Finish it, then come back here, as a free join does.
  const unfinishedOnboarding = onboardingRequired(mineQuery.error, cardsQuery.error);
  const returnPath = `/e/${event.slug}${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`;
  useEffect(() => {
    if (!unfinishedOnboarding) return;
    setPendingPath(returnPath);
    router.replace('/');
  }, [unfinishedOnboarding, returnPath, router]);

  if (config.query.isPending) return <CardSkeletons count={1} />;
  if (config.query.isError) return <ErrorState onRetry={() => void config.query.refetch()} />;
  if (!configured) return <Text tone="muted">{t('pay.paymentsOff')}</Text>;
  if (mineQuery.isPending || cardsQuery.isPending || unfinishedOnboarding)
    return <CardSkeletons count={1} />;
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
  // Never an id that is not in the list: a card removed since the last attempt is dropped.
  const chosen = chosenCard(cards, card, mine.paymentMethodId);
  const view = commitView({ eventStatus: event.status, mine, price, spots: event.spots });
  const amountCents = view.amountCents;
  const amount = money(amountCents, price.currency);
  const goNoGo = goNoGoNote(event.status, price, event.spots.min);
  const webUrl = webEventUrl(appConfig.webUrl, event, invite);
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

  /**
   * The screen after joining (4.5), when that is where the person is now: the payment has just
   * been read again. A failed hold, a waitlist place or a step left to do stays here, and so does
   * someone who has moved to another screen meanwhile.
   */
  function showJoined() {
    const now = qc.getQueryData<Mine>(payKeys.mine(event.id));
    if (now && confirmsJoin(event, now, new Date()) && navigation.isFocused()) {
      router.push({ pathname: '/e/[slug]/in', params: { slug: event.slug } });
    }
  }

  async function run(
    fn: () => Promise<{ action?: Action; changed?: JoinChanged }>,
    shown?: ShownJoin,
  ) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fn();
      // Nothing was charged; the mutation's refresh reads the event and the panel again.
      if (res.changed && shown) setNotice(changedNotice(shown, res.changed));
      if (res.action) {
        const failed = await finish(res.action);
        if (failed) setError(failed);
        else showJoined();
      } else if (shown && !res.changed) {
        showJoined();
      }
    } catch (e) {
      setError(tDynamic(errorKey(e)));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Commit, or join the waitlist, with what the button showed. The API checks it in the same
   * transaction that would take the spot, so a spot that opened (or was taken, or a new amount)
   * since the screen loaded is refused with nothing charged, and the screen asks again.
   */
  function commitAs(shown: ShownJoin) {
    void run(() => actions.commit.mutateAsync({ paymentMethodId: chosen, invite, shown }), shown);
  }
  const noticeLine = notice && (
    <Text variant="smallStrong" accessibilityRole="alert">
      {notice.key === 'pay.amountChanged'
        ? t(notice.key, { amount: money(notice.amountCents ?? 0, price.currency) })
        : t(notice.key)}
    </Text>
  );

  const picker = (
    <CardPicker cards={cards} mode={mode} value={chosen} onChange={(id) => setCard(id)} />
  );
  const giveUp = canGiveUp({ eventStatus: event.status, joinable }) && (
    <GiveUp
      preview={preview}
      busy={busy}
      error={error}
      onConfirm={async (shown) => {
        // The figures on the sheet go with the leave; the API refuses it if leaving now does
        // something else, and the sheet shows what it does now. Any other refusal leaves
        // `refused`, and the sheet reads the figures again.
        let outcome: LeaveAnswer = 'refused';
        await run(async () => {
          const res = await actions.giveUp.mutateAsync(shown);
          outcome = 'leaveChanged' in res ? 'changed' : 'done';
          return {};
        });
        return outcome;
      }}
    />
  );
  const refunds = <RefundLines mine={mine} eventStatus={event.status} />;
  // Passing an offer or leaving the waitlist: nothing is charged or given back, so no figures.
  const leaveWaitlist = () =>
    void run(async () => {
      await actions.giveUp.mutateAsync(undefined);
      return {};
    });

  switch (kind) {
    case 'cancelled':
      // Only the refund: the event page already says the host cancelled.
      return <View style={styles.gap}>{refunds}</View>;
    case 'notHappening':
      // While the payment is being checked, nothing is said about money yet.
      return (
        <Status tone="wait">
          {t(mine.paymentChecking ? 'pay.notHappeningChecking' : 'pay.notHappening')}
        </Status>
      );
    case 'verify': {
      const action = mine.action!;
      return (
        <View style={styles.block}>
          <Status tone="warn">{t('pay.verifyTitle')}</Status>
          <Notice tone="danger" message={error} />
          {cannotPay ? (
            <WebHandoff url={webUrl} />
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
          {/* "Pick another card" is no use in a build that cannot take cards: say where to go. */}
          {!cannotPay && (
            <>
              <Text variant="bodyStrong">{t('pay.fixTitle')}</Text>
              <Text variant="small" tone="muted">
                {t('pay.fixBody')}
              </Text>
            </>
          )}
          <Notice tone="danger" message={error} />
          {cannotPay ? (
            <WebHandoff url={webUrl} />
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
              ? t(line === 'captured' ? chargedLine(event.status) : 'pay.state_held', { amount })
              : line === 'hold_pending'
                ? t(
                    event.status === 'confirmed'
                      ? 'pay.state_charge_pending'
                      : 'pay.state_hold_pending',
                  )
                : t('pay.state_committed')}
          </Text>
          {goNoGo && (
            <Text variant="small" tone="muted">
              {t('pay.happensIf', { min: goNoGo.min, when: shortDateTime(goNoGo.when) })}
            </Text>
          )}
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
          {noticeLine}
          <Notice tone="danger" message={error} />
          {cannotPay ? (
            <WebHandoff url={webUrl} />
          ) : (
            <>
              {picker}
              <Button
                size="lg"
                block
                loading={busy}
                disabled={!chosen}
                label={t('pay.takeSpot')}
                // The offered spot is this person's (spots.open counts it): never the waitlist.
                onPress={() => commitAs({ waitlist: false, amountCents })}
              />
            </>
          )}
          <Button tone="quiet" label={t('pay.passOffer')} disabled={busy} onPress={leaveWaitlist} />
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
            onPress={leaveWaitlist}
          />
        </View>
      );
    case 'history':
    case 'commit': {
      // The event is over: nothing to join or give up, but what happened to the money is true.
      const after = kind === 'history' ? afterEventLines(mine, event.status) : null;
      if (after) {
        return (
          <View style={styles.gap}>
            {after.chargedCents !== null && (
              <Text variant="small">
                {t('pay.state_captured_over', {
                  amount: money(after.chargedCents, price.currency),
                })}
              </Text>
            )}
            {after.notCharged && <Text variant="small">{t(after.notChargedLine)}</Text>}
            {refunds}
          </View>
        );
      }
      const h = historyLines(mine);
      const history =
        h.checking || h.released || h.captureFailed || h.refund || h.refunded ? (
          <View style={styles.gap}>
            {h.checking && <Text variant="small">{t('pay.checking')}</Text>}
            {h.released && <Text variant="small">{t('pay.state_released')}</Text>}
            {h.captureFailed && <Text variant="small">{t('pay.state_capture_failed')}</Text>}
            {refunds}
          </View>
        ) : null;
      if (kind === 'history') return history;
      return (
        <View style={styles.block}>
          {history}
          <PriceLines
            price={price}
            minSpots={event.spots.min}
            amountCents={amountCents}
            feePaid={view.feePaid}
            chargesNow={view.chargesNow}
            waitlist={view.waitlist}
            startRef={startRef}
          />
          {noticeLine}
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
                label={view.waitlist ? t('pay.joinWaitlist') : t('pay.commitPaid', { amount })}
                onPress={() => commitAs({ waitlist: view.waitlist, amountCents })}
              />
            </>
          )}
        </View>
      );
    }
  }
}

/**
 * "I can't make it" on a paid plan, for the screen after joining: the same sheet, figures and
 * answers as in the panel.
 */
export function LeavePaid({ event }: { event: Detail }) {
  const preview = useCancelPreview(event.id, true);
  const { giveUp } = usePaidActions(event.id, event.slug);
  return (
    <GiveUp
      preview={preview}
      busy={giveUp.isPending}
      error={giveUp.error ? tDynamic(errorKey(giveUp.error)) : null}
      onConfirm={(shown) =>
        giveUp.mutateAsync(shown).then(
          (res) => ('leaveChanged' in res ? 'changed' : 'done'),
          () => 'refused',
        )
      }
    />
  );
}

/**
 * This build cannot take or check a card (the API is on Stripe and the app has no publishable
 * key), but the person has a step to finish before a deadline. Tell them to finish on the
 * website, with a button when the web address is a safe https one.
 */
function WebHandoff({ url }: { url: string | null }) {
  return (
    <View style={styles.gap}>
      <Text variant="small">{t('pay.needsWeb')}</Text>
      {url && (
        <Button
          size="lg"
          block
          label={t('pay.openWeb')}
          onPress={() => void WebBrowser.openBrowserAsync(url)}
        />
      )}
    </View>
  );
}

function RefundLines({ mine, eventStatus }: { mine: Mine; eventStatus: string }) {
  const r = refundLines(mine, eventStatus);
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
  busy,
  error,
  onConfirm,
}: {
  preview: Pick<
    UseQueryResult<Schemas['CancelPreviewDto']>,
    'data' | 'dataUpdatedAt' | 'isFetching' | 'isError' | 'refetch'
  >;
  busy: boolean;
  error: string | null;
  /** Gives the spot up with the figures shown, and says how the API answered. */
  onConfirm: (shown: Schemas['CancelPreviewDto']) => Promise<LeaveAnswer>;
}) {
  // The API refused the leave because the figures changed: the new ones are on screen now.
  const [changed, setChanged] = useState(false);
  // Opening the sheet fetches the preview again, so the refund shown is not an old one. The
  // confirm button waits for data stamped after the open: a fetch cancelled by a newer one
  // resolves early with no error, so only the data's own timestamp says it is fresh.
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const state = previewState({
    openedAt: openedAt ?? Number.POSITIVE_INFINITY,
    dataUpdatedAt: preview.dataUpdatedAt,
    isFetching: preview.isFetching,
    isError: preview.isError,
  });
  const loading = state === 'loading';
  const failed = state === 'failed';
  // Opening, and trying again after a failure, both ask for the preview again.
  function open() {
    setOpenedAt(Date.now());
    setChanged(false);
    void preview.refetch();
  }
  if (openedAt === null) return <Button tone="quiet" label={t('event.leave')} onPress={open} />;
  const data = preview.data ?? null;
  const copy = cancelCopy(data);
  return (
    <View style={styles.sheet} accessibilityLabel={t('pay.cancelTitle')}>
      <Text variant="bodyStrong">{t('pay.cancelTitle')}</Text>
      {loading ? (
        <CardSkeletons count={1} />
      ) : failed ? (
        <>
          <Notice tone="danger" message={t('errors.generic')} />
          <Button tone="secondary" label={t('common.retry')} onPress={open} />
        </>
      ) : copy.kind === 'checking' ? (
        <Text variant="small">{t('pay.cancelChecking')}</Text>
      ) : copy.kind === 'free' || !data ? (
        <Text variant="small">{t('pay.cancelFree')}</Text>
      ) : (
        <>
          <Text variant="small">
            {copy.kind === 'refund'
              ? t('pay.cancelRefund', {
                  paid: money(data.paidCents),
                  refund: money(data.refundCents),
                })
              : t('pay.cancelNoRefund', { paid: money(data.paidCents) })}
          </Text>
          {'refill' in copy && copy.refill && data.waitEndsAt && (
            <Text variant="small" tone="muted">
              {t('pay.cancelRefill', {
                when: shortDateTime(data.waitEndsAt),
                refill: money(data.ifRefilledCents),
              })}
            </Text>
          )}
        </>
      )}
      {changed && (
        <Text variant="smallStrong" accessibilityRole="alert">
          {t('pay.leaveChanged')}
        </Text>
      )}
      <Notice tone="danger" message={error} />
      <View style={styles.row}>
        <Button
          tone="secondary"
          label={t('pay.cancelYes')}
          loading={busy}
          disabled={loading || failed || !data}
          onPress={() => {
            if (!data) return;
            void onConfirm(data).then((answer) => {
              const next = afterLeave(answer, Date.now());
              setChanged(next.changed);
              if (next.reopenedAt !== null) {
                // The old figures may not hold any more: Confirm waits for a fresh preview.
                setOpenedAt(next.reopenedAt);
                void preview.refetch();
              }
            });
          }}
        />
        <Button tone="quiet" label={t('pay.keepSpot')} onPress={() => setOpenedAt(null)} />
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
  sheet: {
    width: '100%',
    gap: space[3],
    padding: space[4],
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
});
