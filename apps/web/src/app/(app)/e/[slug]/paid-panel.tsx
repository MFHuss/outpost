'use client';

import { useEffect, useId, useRef, useState, useTransition, type Ref, type RefObject } from 'react';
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
import { useOutcomeFocus, useSwapFocus, type Acted } from '@/components/swap-focus';
import { shortDateTime } from '@/lib/format';
import { money } from '@/lib/money';
import { joinedPath } from '@/lib/joined-path';
import {
  afterEventLines,
  cancelledLines,
  changedNotice,
  chargedLine,
  chosenCard,
  commitView,
  freeLeaveLine,
  goNoGoNote,
  refundLines,
  withAdded,
  withLeaveChanged,
  type ShownJoin,
  unpaidLine,
} from '@/lib/paid-state';
import {
  commitPaid,
  fixCard,
  getCancelPreview,
  giveUpSpot,
  type CommitResult,
} from '../../pay-actions';
import { PriceLines } from './price-lines';

type Price = Schemas['PriceDto'];
type Mine = Schemas['MyPaymentDto'];
type Preview = Schemas['CancelPreviewDto'];

export interface PaidPanelProps {
  eventId: string;
  slug: string;
  invite?: string;
  eventStatus: string;
  joinable: boolean;
  spots: { taken: number; max: number; min: number; open: number };
  price: Price;
  mine: Mine;
  cards: SavedCard[];
  provider: CardProvider;
}

/** A saved card to pay with, or a new one (4.2 and 4.7). */
function CardPicker({
  cards,
  provider,
  value,
  onChange,
  onAdded,
}: {
  cards: SavedCard[];
  provider: CardProvider;
  value: string | undefined;
  onChange: (id: string) => void;
  /** A card saved here: listed and chosen at once, before the page is read again. */
  onAdded: (card: SavedCard) => void;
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
              className="flex min-h-14 cursor-pointer items-center rounded-md border-[1.5px] border-border-strong bg-surface-raised px-4 outline-none data-[selected]:border-accent data-[selected]:bg-surface data-[selected]:ring-1 data-[selected]:ring-accent data-[focus-visible]:outline-solid data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-info"
            >
              <CardLine card={c} />
            </Radio>
          ))}
        </RadioGroup>
      )}
      {adding ? (
        <CardForm
          provider={provider}
          onSaved={(id, card) => {
            setAdding(false);
            if (card) onAdded(card);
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

function Status({
  tone,
  ref,
  children,
}: {
  tone: 'ok' | 'wait' | 'warn';
  ref?: Ref<HTMLParagraphElement>;
  children: React.ReactNode;
}) {
  const Icon = tone === 'ok' ? CheckCircle : tone === 'wait' ? Hourglass : WarningCircle;
  const color = tone === 'ok' ? 'text-success' : tone === 'warn' ? 'text-danger' : 'text-text';
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role="status"
      className={`flex items-start gap-2 text-base font-semibold ${color}`}
    >
      <Icon aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/**
 * Runs a payment action, then 3-D Secure if the bank asks for it. `actedRef` tells the panel
 * that the next screen is this person's doing, so focus follows it there.
 */
function usePay(provider: CardProvider, slug: string, actedRef: RefObject<Acted>) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  // What changed since the button was drawn; the page has been read again by then.
  const [notice, setNotice] = useState<ReturnType<typeof changedNotice>>();
  const router = useRouter();
  const run = (fn: () => Promise<CommitResult>, shown?: ShownJoin) =>
    start(async () => {
      setError(undefined);
      setNotice(undefined);
      actedRef.current = 'running';
      const res = await fn();
      if (res.changed && shown) {
        actedRef.current = false;
        setNotice(changedNotice(shown, res.changed));
        return router.refresh();
      }
      if (res.error) {
        actedRef.current = false;
        return setError(tDynamic(res.error));
      }
      if (res.action) {
        const failed = await finishAction(provider, slug, res.action);
        if (!failed) {
          // The page after joining (screen 4.5). It reads the outcome itself, and sends anyone
          // whose payment still needs something back here.
          actedRef.current = false;
          return router.push(joinedPath(slug));
        }
        setError(failed);
      }
      actedRef.current = 'done';
      router.refresh();
    });
  return { pending, error, notice, run };
}

/** Screen 4.9: what giving up the spot gives back, read again each time the sheet opens. */
export function CancelSpot({
  props,
  actedRef,
}: {
  props: Pick<PaidPanelProps, 'eventId' | 'slug' | 'provider'>;
  actedRef: RefObject<Acted>;
}) {
  const [asking, setAsking] = useState(false);
  const { trigger, panel } = useSwapFocus(asking);
  const [preview, setPreview] = useState<
    { state: 'loading' } | { state: 'failed' } | { state: 'ready'; data: Preview }
  >({ state: 'loading' });
  // Each open or retry gets a number; an answer to an earlier one is ignored.
  const asked = useRef(0);
  // The API refused the leave because the figures changed: the new ones are on screen now.
  const [changed, setChanged] = useState(false);
  const { pending, error, run } = usePay(props.provider, props.slug, actedRef);

  /**
   * "Give up my spot" with the figures on screen. If leaving now does something else (go/no-go
   * charged the card, or the 48-hour line passed, while the sheet was open) nothing happens and
   * the sheet shows what leaving does now. Any other refusal reads the figures again, so the
   * old ones are never left above the button.
   */
  function confirm(shown: Preview) {
    run(async () => {
      const res = await giveUpSpot({ eventId: props.eventId, slug: props.slug }, shown);
      if (res.leaveChanged) {
        asked.current++;
        const old = preview.state === 'ready' ? preview.data : undefined;
        setPreview({ state: 'ready', data: withLeaveChanged(old, res.leaveChanged) });
        setChanged(true);
        return {};
      }
      if (res.error) load();
      return { error: res.error, done: res.done };
    });
  }

  function load() {
    const n = ++asked.current;
    setChanged(false);
    setPreview({ state: 'loading' });
    const settle = (next: typeof preview) => {
      if (n === asked.current) setPreview(next);
    };
    getCancelPreview(props.eventId).then(
      (res) =>
        settle('preview' in res ? { state: 'ready', data: res.preview } : { state: 'failed' }),
      () => settle({ state: 'failed' }),
    );
  }
  function open() {
    setAsking(true);
    load();
  }
  function close() {
    asked.current++;
    setAsking(false);
  }

  if (!asking) {
    return (
      <Button ref={trigger} tone="quiet" className="self-start px-0" onPress={open}>
        {t('event.leave')}
      </Button>
    );
  }
  const p = preview.state === 'ready' ? preview.data : null;
  return (
    <div
      ref={panel}
      tabIndex={-1}
      role="group"
      aria-label={t('pay.cancelTitle')}
      className="flex flex-col gap-3 rounded-md bg-surface-muted p-4"
    >
      <p className="font-body text-base font-bold text-text">{t('pay.cancelTitle')}</p>
      {preview.state === 'loading' ? (
        <p role="status" className="text-sm text-text-muted">
          {t('common.loading')}
        </p>
      ) : preview.state === 'failed' ? (
        <>
          <FormError message={t('errors.generic')} />
          <Button
            tone="secondary"
            className="self-start"
            onPress={() => {
              // This button goes while the figures load again.
              panel.current?.focus();
              load();
            }}
          >
            {t('common.retry')}
          </Button>
        </>
      ) : !p || p.paidCents === 0 ? (
        <p className="text-sm text-text">{t(freeLeaveLine(p))}</p>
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
      {changed && (
        <p role="status" className="text-sm font-semibold text-text">
          {t('pay.leaveChanged')}
        </p>
      )}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button tone="secondary" isDisabled={pending || !p} onPress={() => p && confirm(p)}>
          {t('pay.cancelYes')}
        </Button>
        <Button tone="quiet" onPress={close}>
          {t('pay.keepSpot')}
        </Button>
      </div>
    </div>
  );
}

/** Screens 4.2 and 4.6 to 4.9 for a paid event, in whatever state the person is in. */
export function PaidPanel(props: PaidPanelProps) {
  const { mine, price } = props;
  const view = commitView({
    eventStatus: props.eventStatus,
    mine,
    price,
    spots: props.spots,
  });
  const amount = money(view.amountCents, price.currency);
  const goNoGo = goNoGoNote(props.eventStatus, price, props.spots.min);
  // Never an id that is not in the list: a card removed since the last attempt is dropped. A
  // card added here is in the list straight away, so it is chosen, not the one just declined.
  const [picked, setCard] = useState<string | undefined>();
  const [added, setAdded] = useState<SavedCard[]>([]);
  const cards = withAdded(props.cards, added);
  const card = chosenCard(cards, picked, mine.paymentMethodId);
  const addCard = (c: SavedCard) => setAdded((was) => withAdded(was, [c]));
  const actedRef = useRef<Acted>(false);
  const { pending, error, notice, run } = usePay(props.provider, props.slug, actedRef);
  // The button pressed goes when the state changes, so focus follows to what replaced it.
  const outcomeRef = useOutcomeFocus(
    [mine.status, !!mine.action, mine.paymentState === 'hold_failed', !!mine.offerExpiresAt].join(),
    actedRef,
    pending,
  );
  const joinedId = useId();
  const shown: ShownJoin = { waitlist: view.waitlist, amountCents: view.amountCents };
  const noticeLine = notice && (
    <p role="status" className="text-sm font-semibold text-text">
      {notice.key === 'pay.amountChanged'
        ? t(notice.key, { amount: money(notice.amountCents ?? 0, price.currency) })
        : t(notice.key)}
    </p>
  );
  const ids = { eventId: props.eventId, slug: props.slug, invite: props.invite };
  const { setTearing } = useTearOff();
  useEffect(
    () => setTearing(pending && mine.status === 'none'),
    [pending, mine.status, setTearing],
  );

  // After go/no-go said no (4.6).
  if (props.eventStatus === 'not_happening') {
    return <Status tone="wait">{t(unpaidLine(mine, 'off')!)}</Status>;
  }

  const lines = refundLines(mine, props.eventStatus);
  const refundBlock = (
    <>
      {lines.refund && (
        <p className="text-sm text-text">
          {lines.refund === 'pending'
            ? t('pay.refundPending', { amount: money(mine.refundPendingCents) })
            : t('pay.refundWaiting')}
        </p>
      )}
      {lines.refunded && (
        <p className="text-sm text-text">
          {t('pay.refunded', { amount: money(mine.refundedCents) })}
        </p>
      )}
    </>
  );

  // The host called it off: the banner says so, and only the money is still true. What the
  // person's spot said before (going, held, waitlisted) is over.
  if (props.eventStatus === 'cancelled_by_host') {
    const line = unpaidLine(mine, 'history');
    return line || cancelledLines(mine) ? (
      <div className="flex flex-col gap-1">
        {line && <p className="text-sm text-text">{t(line)}</p>}
        {refundBlock}
      </div>
    ) : null;
  }

  if (mine.status === 'going') {
    // 3-D Secure still to finish (4.2).
    if (mine.action) {
      const action = mine.action;
      return (
        <div className="flex flex-col gap-3">
          <Status tone="warn" ref={outcomeRef}>
            {t('pay.verifyTitle')}
          </Status>
          <FormError message={error} />
          <Button
            size="lg"
            block
            isDisabled={pending}
            onPress={() => run(async () => ({ action }))}
          >
            {props.provider.provider === 'fake' ? t('pay.verifyTest') : t('pay.verifyButton')}
          </Button>
          <CancelSpot props={props} actedRef={actedRef} />
        </div>
      );
    }
    // A hold failed (4.7): another card within the window, or the spot goes.
    if (mine.paymentState === 'hold_failed') {
      return (
        <div className="flex flex-col gap-4">
          <Status tone="warn" ref={outcomeRef}>
            {t('pay.holdFailed', {
              deadline: mine.holdFixBy ? shortDateTime(String(mine.holdFixBy)) : '',
            })}
          </Status>
          <p className="font-body text-base font-bold text-text">{t('pay.fixTitle')}</p>
          <p className="text-sm text-text-muted">{t('pay.fixBody')}</p>
          <FormError message={error} />
          <CardPicker
            cards={cards}
            provider={props.provider}
            value={card}
            onChange={setCard}
            onAdded={addCard}
          />
          <Button
            size="lg"
            block
            isDisabled={pending || !card}
            onPress={() => run(() => fixCard(ids, card!))}
          >
            {t('pay.fixTry')}
          </Button>
          <CancelSpot props={props} actedRef={actedRef} />
        </div>
      );
    }
    const state = mine.paymentState ?? 'committed';
    const captured = ['captured', 'refund_pending', 'partially_refunded', 'refunded'].includes(
      state,
    );
    return (
      <div className="flex flex-col gap-3">
        {/* Named by both lines, so "You're in" and what happens to the card are read together. */}
        <p
          ref={outcomeRef}
          tabIndex={-1}
          role="group"
          aria-labelledby={`${joinedId}-in ${joinedId}-money`}
          id={`${joinedId}-in`}
          className="flex items-center gap-2 text-lg font-bold text-success"
        >
          <CheckCircle aria-hidden weight="fill" className="size-6" />
          {t('event.youreIn')}
        </p>
        <p id={`${joinedId}-money`} className="text-sm text-text">
          {captured
            ? t(chargedLine(props.eventStatus), { amount })
            : state === 'held'
              ? t(mine.paymentChecking ? 'pay.state_held_checking' : 'pay.state_held', { amount })
              : state === 'hold_pending'
                ? t(
                    props.eventStatus === 'confirmed'
                      ? 'pay.state_charge_pending'
                      : 'pay.state_hold_pending',
                  )
                : t(mine.paymentChecking ? 'pay.checking' : 'pay.state_committed')}
        </p>
        {goNoGo && (
          <p className="text-sm text-text-muted">
            {t('pay.happensIf', {
              count: goNoGo.min,
              min: goNoGo.min,
              when: shortDateTime(goNoGo.when),
            })}
          </p>
        )}
        {refundBlock}
        {props.joinable || props.eventStatus === 'confirmed' ? (
          <CancelSpot props={props} actedRef={actedRef} />
        ) : null}
      </div>
    );
  }

  if (mine.status === 'waitlisted') {
    // A spot opened for me (4.8).
    if (mine.offerExpiresAt) {
      return (
        <div className="flex flex-col gap-3">
          <Status tone="ok" ref={outcomeRef}>
            {t('pay.offerTitle', { time: shortDateTime(String(mine.offerExpiresAt)) })}
          </Status>
          {props.eventStatus === 'confirmed' && (
            <p className="text-sm text-text">{t('pay.offerChargeNow', { amount })}</p>
          )}
          {noticeLine}
          <FormError message={error} />
          <CardPicker
            cards={cards}
            provider={props.provider}
            value={card}
            onChange={setCard}
            onAdded={addCard}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="lg"
              isDisabled={pending || !card}
              onPress={() => {
                // The offered spot is this person's (spots.open counts it), so it is never the waitlist.
                const offer = { waitlist: false, amountCents: view.amountCents };
                run(() => commitPaid(ids, card, offer), offer);
              }}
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
        <Status tone="wait" ref={outcomeRef}>
          {t('pay.onWaitlist')}
        </Status>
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

  // The event is over: nothing to join or cancel, but what happened to the money is still true.
  const after = afterEventLines(mine, props.eventStatus);
  if (after) {
    return (
      <div className="flex flex-col gap-1">
        {after.chargedCents !== null && (
          <p className="text-sm text-text">
            {t('pay.state_captured_over', { amount: money(after.chargedCents, price.currency) })}
          </p>
        )}
        {after.notCharged && <p className="text-sm text-text">{t(unpaidLine(mine, 'over')!)}</p>}
        {refundBlock}
      </div>
    );
  }

  // Not in, or gave the spot up: what happened to the money, then the commit sheet (4.2).
  const unpaid = unpaidLine(mine, 'history');
  const history =
    mine.status === 'cancelled' && mine.paymentState ? (
      // Focus goes to the join button after leaving, or here when there is no way back in.
      <div
        ref={props.joinable ? undefined : outcomeRef}
        tabIndex={-1}
        role="status"
        className="flex flex-col gap-1"
      >
        {unpaid && <p className="text-sm text-text">{t(unpaid)}</p>}
        {refundBlock}
      </div>
    ) : null;
  if (!props.joinable) return history;

  return (
    <div className="flex flex-col gap-4">
      {history}
      <PriceLines
        price={price}
        amountCents={view.amountCents}
        feePaid={view.feePaid}
        chargesNow={view.chargesNow}
        waitlist={view.waitlist}
        minSpots={props.spots.min}
      />
      {noticeLine}
      <FormError message={error} />
      <CardPicker
        cards={cards}
        provider={props.provider}
        value={card}
        onChange={setCard}
        onAdded={addCard}
      />
      <Button
        ref={outcomeRef}
        size="lg"
        block
        isDisabled={pending || !card}
        onPress={() => run(() => commitPaid(ids, card, shown), shown)}
      >
        {view.waitlist ? t('pay.joinWaitlist') : t('pay.commitPaid', { amount })}
      </Button>
    </div>
  );
}
