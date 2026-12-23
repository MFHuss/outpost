// What the page after joining may say (screen 4.5), as plain functions so the rules are
// unit-tested. It only repeats what the API says is true for this person now.
import { t } from '@outpost/i18n';
import { isCalledOff, isJoinableNow } from '@/lib/event-status';
import { deadline } from '@/lib/format';
import { money } from '@/lib/money';
import { chargedLine, joinAmountCents } from '@/lib/paid-state';
import { hasEnded, leavingLine, standingOf, type EventDetail, type MyPayment } from '../view';

const CHARGED = ['captured', 'refund_pending', 'partially_refunded', 'refunded'];
const FAILED = ['hold_failed', 'capture_failed', 'released'];

/**
 * Whether "You're in" is true and nothing is left to do. A bank check to finish, or a card that
 * didn't go through, is on the event page, and so is everything about a plan that is over or off.
 */
export function confirmsJoin(event: EventDetail, mine: MyPayment | null, now: Date): boolean {
  if (event.viewer.role === 'host' || isCalledOff(event.status) || hasEnded(event, now)) {
    return false;
  }
  // The money has to be readable too: this page never leaves it out.
  if (event.price && !mine) return false;
  if (standingOf(event, mine) !== 'going') return false;
  return !mine || (!mine.action && !FAILED.includes(mine.paymentState ?? ''));
}

/** What has happened to the person's card, in the event page's words. */
export function moneyLine(event: EventDetail, mine: MyPayment): string {
  const state = mine.paymentState ?? 'committed';
  const amount = money(joinAmountCents(mine), event.price?.currency);
  if (CHARGED.includes(state)) return t(chargedLine(event.status), { amount });
  if (mine.paymentChecking) {
    // The hold there is now is known, whatever became of the earlier payment.
    return state === 'held' ? t('pay.state_held_checking', { amount }) : t('pay.checking');
  }
  // Confirmed: "unless it happens" is behind us, and the charge is on its way.
  if (event.status === 'confirmed') return t('pay.state_charge_pending');
  if (state === 'held') return t('pay.state_held', { amount });
  return t(state === 'hold_pending' ? 'pay.state_hold_pending' : 'pay.state_committed');
}

/** What leaving costs now, beside "I can't make it". Null when free, and while nobody knows. */
export function leaveCost(event: EventDetail, mine: MyPayment | null, now: Date): string | null {
  if (!event.price || mine?.paymentChecking || !isJoinableNow(event, now)) return null;
  if (event.status === 'confirmed') return leavingLine(event, mine, now);
  const when = deadline(event.price.goNoGoAt, event.timezone, now);
  return when && t('joined.freeUntil', { when });
}
