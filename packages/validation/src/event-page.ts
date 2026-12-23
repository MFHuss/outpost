// What the event page and the page after joining say (docs/design/your-week-build-plan.md, W5 and
// W6), as plain functions shared by the web and the Expo app. The join panels decide what a person
// can do; nothing here changes that. The clock is passed in, like in week.ts.
import { t } from '@outpost/i18n';
import { isCalledOff, isJoinableNow, isOverStatus, showsNoChargeNotice } from './event-status.js';
import { deadline, eventDayTime, money, shortMoney } from './event-words.js';
import { formatInZone } from './time.js';
import type { WeekEvent } from './week.js';

/** The fields these rules read. The API's PageEventDto fits. */
export interface PageEvent extends WeekEvent {
  timezone: string;
  visibility: string;
  placeName: string | null;
  placePrivate: boolean;
  /** Only sent to people who may see it. */
  place: { name: string; address: string } | null;
  host: { displayName: string };
  spots: { taken: number; min: number; max: number; open: number };
  price: {
    allInCents: number;
    currency: string;
    refundPolicy: 'none' | 'half' | 'full_until_48h';
    goNoGoAt: string | null;
  } | null;
  dayPlan?: string[];
  joinNeedsInvite: boolean;
}

/** Where a person's spot and money stand on a paid event. The API's PagePaymentDto fits. */
export interface PagePayment {
  status: string;
  paymentState?: string | null;
  amountCents?: number | null;
  joinPriceCents: number;
  paymentChecking: boolean;
  /** 3-D Secure still to finish. */
  action?: unknown;
}

export interface Viewer {
  kind: 'visitor' | 'settingUp' | 'member';
  /** Where a member stands on a paid event. Null when it's free, or when it could not be read. */
  mine: PagePayment | null;
}

/** What the button charges. Going: the price frozen at commit. Otherwise what joining charges now. */
export function joinAmountCents(
  mine: Pick<PagePayment, 'status' | 'amountCents' | 'joinPriceCents'>,
): number {
  return mine.status === 'going' ? (mine.amountCents ?? mine.joinPriceCents) : mine.joinPriceCents;
}

/**
 * Which "you were charged" sentence a going person reads. Once the event is over, "It's
 * happening" is stale: they were charged and it is done.
 */
export function chargedLine(eventStatus: string): 'pay.state_captured' | 'pay.state_captured_over' {
  return isOverStatus(eventStatus) ? 'pay.state_captured_over' : 'pay.state_captured';
}

type Standing = 'none' | 'going' | 'waitlisted' | 'requested' | 'declined';

/** Where this person stands now. A spot they gave up is no spot. */
export function standingOf(event: PageEvent, mine: PagePayment | null): Standing {
  const status = mine ? mine.status : event.viewer.participationStatus;
  return status === 'going' ||
    status === 'waitlisted' ||
    status === 'requested' ||
    status === 'declined'
    ? status
    : 'none';
}

const isHosting = (event: PageEvent) => event.viewer.role === 'host';

/** Reads an invite-only plan they are not in, without the invite: what joining does isn't theirs. */
const lacksInvite = (event: PageEvent, mine: PagePayment | null) =>
  event.joinNeedsInvite && standingOf(event, mine) === 'none';

/**
 * The all-in price as this person would pay it, or did: someone rejoining after go/no-go already
 * paid the Outpost fee. The plan's own price for everyone else, and once joining is over.
 */
export function priceCents(event: PageEvent, mine: PagePayment | null, now: Date): number | null {
  if (!event.price) return null;
  const theirs =
    mine && (mine.status === 'going' || (isJoinableNow(event, now) && !lacksInvite(event, mine)));
  return theirs ? joinAmountCents(mine) : event.price.allInCents;
}

/** Over by its status, or by the clock before the job that completes it has run. */
export function hasEnded(event: Pick<PageEvent, 'status' | 'endsAt'>, now: Date): boolean {
  return (
    isOverStatus(event.status) ||
    (['open', 'confirmed'].includes(event.status) && new Date(event.endsAt) <= now)
  );
}

export interface CountLine {
  text: string;
  /** signal: a deadline. good: it's on. plain: everything else. */
  tone: 'signal' | 'good' | 'plain';
}

/** Where a paid plan stands with go/no-go. Null for a free one, and once people can't join. */
export function decisionLine(event: PageEvent, now: Date): CountLine | null {
  const { spots, price } = event;
  if (!price || !isJoinableNow(event, now)) return null;
  if (event.status === 'confirmed') return { text: t('event.happening'), tone: 'good' };
  const when = deadline(price.goNoGoAt, event.timezone, now);
  if (!when) return null;
  const needed = Math.max(spots.min - spots.taken, 0);
  return needed > 0
    ? { text: t('eventPage.needs', { count: needed, when }), tone: 'signal' }
    : { text: t('planCard.enoughIn', { when }), tone: 'plain' };
}

/** The lines under "6 of 11 in". None once people can no longer join. */
export function countLines(event: PageEvent, mine: PagePayment | null, now: Date): CountLine[] {
  if (!isJoinableNow(event, now)) return [];
  const { spots, price } = event;
  const needed = Math.max(spots.min - spots.taken, 0);
  const lines: CountLine[] = [];

  if (!price) {
    if (spots.open <= 0) return [{ text: t('event.fullFree'), tone: 'plain' }];
    if (!isHosting(event) && spots.min > 1 && needed > 0) {
      const hoping = { name: event.host.displayName, min: spots.min };
      return [{ text: t('planCard.hopingFor', hoping), tone: 'plain' }];
    }
    return [{ text: t('event.spotsLeft', { count: spots.open }), tone: 'plain' }];
  }

  const decision = decisionLine(event, now);
  if (decision) lines.push(decision);
  if (spots.open <= 0) {
    // Only someone with no place yet is told about the waitlist.
    const canWait =
      !isHosting(event) && !event.joinNeedsInvite && standingOf(event, mine) === 'none';
    lines.push({ text: t(canWait ? 'event.full' : 'event.fullFree'), tone: 'plain' });
  }
  return lines;
}

/**
 * Whether a payment of theirs may still be going through: it is being checked, or they have had a
 * spot here and their payment could not be read (yet). Then nothing is promised about a charge.
 * The event's own `viewer.paymentChecking` is not enough: it is left out for a hold.
 */
const chargeUnknown = (event: PageEvent, mine: PagePayment | null) =>
  mine ? mine.paymentChecking : !!event.viewer.participationStatus;

/**
 * "You won't be charged unless it happens" is a promise to a guest, while the event is open. It
 * is left out while nobody knows what became of a payment of theirs (`chargeUnknown`).
 */
export function promisesNoCharge(event: PageEvent, mine: PagePayment | null, now: Date): boolean {
  return (
    !!event.price &&
    !isHosting(event) &&
    !lacksInvite(event, mine) &&
    !chargeUnknown(event, mine) &&
    showsNoChargeNotice(event, now)
  );
}

export interface Step {
  key: string;
  /** money: about paying. day: the day itself. */
  tone: 'money' | 'day';
  when?: string;
  title: string;
  body?: string;
}

/** "What happens, in order". Empty when it would say nothing the page doesn't, or nothing true. */
export function timelineSteps(event: PageEvent, viewer: Viewer, now: Date): Step[] {
  if (isCalledOff(event.status) || hasEnded(event, now)) return [];
  const { price, place, spots } = event;
  const { mine } = viewer;
  const day = (event.dayPlan ?? []).map((title, i): Step => ({
    key: `day-${i}`,
    tone: 'day',
    title,
  }));
  if (!price && day.length === 0) return [];

  const steps: Step[] = [];
  const standing = standingOf(event, mine);
  const undecided = !!price && (event.status === 'open' || event.status === 'draft');
  const canJoin = isJoinableNow(event, now) && !event.joinNeedsInvite;

  if (
    undecided &&
    canJoin &&
    !isHosting(event) &&
    standing === 'none' &&
    !chargeUnknown(event, mine)
  ) {
    steps.push({
      key: 'in',
      tone: 'money',
      when: t('eventPage.today'),
      title: t(spots.open <= 0 ? 'pay.joinWaitlist' : 'eventPage.sayIn'),
      body: t('eventPage.sayInBody'),
    });
  }
  if (undecided && price.goNoGoAt) {
    // "Your card" is only true of someone whose card is on it, or who can take a spot now.
    const theirs =
      !isHosting(event) &&
      (standing === 'going'
        ? mine?.paymentState !== 'hold_failed'
        : standing === 'none' && canJoin && spots.open > 0);
    const cents = theirs && mine ? joinAmountCents(mine) : price.allInCents;
    const amount = money(cents, price.currency);
    steps.push({
      key: 'decision',
      tone: 'money',
      when: eventDayTime(price.goNoGoAt, event.timezone),
      title: t('eventPage.decision'),
      body: t(theirs ? 'eventPage.decisionBody' : 'eventPage.decisionBodyOthers', {
        count: spots.min,
        amount,
      }),
    });
  }
  steps.push({
    key: 'meet',
    tone: 'day',
    when: eventDayTime(event.startsAtLocal, event.timezone),
    // A private place has no name of its own ("Near Bridgeland" is not where to meet).
    title: place
      ? t('eventPage.meetAt', { place: event.placePrivate ? place.address : place.name })
      : t('eventPage.meetUp'),
    body: place ? undefined : t('event.locationHidden'),
  });
  return [...steps, ...day];
}

/** "$33 all in", or "Free". */
export function priceText(event: PageEvent, mine: PagePayment | null, now: Date): string {
  const cents = priceCents(event, mine, now);
  return cents === null
    ? t('event.free')
    : t('pay.allIn', { amount: shortMoney(cents, event.price?.currency) });
}

export interface CommitBarText {
  price: string;
  note: string;
  label: string;
}

/**
 * The bar at the foot of a phone's screen: null unless this person has no spot and could take
 * one (or a place on the waitlist). `paymentsReady` is false when the paid panel can't offer it.
 */
export function commitBarText(
  event: PageEvent,
  viewer: Viewer,
  now: Date,
  paymentsReady = true,
): CommitBarText | null {
  const { price, spots } = event;
  const { mine, kind } = viewer;
  if (!isJoinableNow(event, now) || event.joinNeedsInvite || isHosting(event)) return null;
  if (standingOf(event, mine) !== 'none') return null;
  if (price ? kind === 'member' && !paymentsReady : spots.open <= 0) return null;

  if (!price) {
    return {
      price: t('event.free'),
      note: t('event.spots', { count: spots.taken, max: spots.max }),
      label: t(event.visibility === 'approval' ? 'event.askToJoin' : 'event.commit'),
    };
  }
  const full = spots.open <= 0;
  return {
    price: priceText(event, mine, now),
    note: full
      ? t('event.fullFree')
      : event.status === 'confirmed'
        ? t('event.happening')
        : chargeUnknown(event, mine)
          ? t('event.spots', { count: spots.taken, max: spots.max })
          : t('pay.noChargeUnless'),
    label: t(full ? 'pay.joinWaitlist' : 'event.commit'),
  };
}

/**
 * What leaving costs, for a guest of a paid event that has not started. Not called free while
 * nobody knows what became of a payment of theirs, like `leaveCost`.
 */
export function leavingLine(event: PageEvent, mine: PagePayment | null, now: Date): string | null {
  const { price } = event;
  if (!price || isHosting(event) || !isJoinableNow(event, now)) return null;
  if (lacksInvite(event, mine)) return null;
  const policy = t(`pay.policy_${price.refundPolicy}`);
  if (event.status === 'confirmed') {
    return `${t('pay.policyLabel')}: ${policy}. ${t('pay.feeNotRefunded')}`;
  }
  if (chargeUnknown(event, mine)) return null;
  const when = deadline(price.goNoGoAt, event.timezone, now);
  return when
    ? `${t('eventPage.leaveFree', { when })} ${t('eventPage.leaveAfter', { policy })}`
    : null;
}

/** The start time and the day, for the block that stands in for a missing photo. */
export function noPhotoText(event: PageEvent): { time: string; line: string } {
  const part = (opts: Intl.DateTimeFormatOptions) =>
    formatInZone(event.startsAtLocal, event.timezone, opts);
  const day = part({ weekday: 'long' });
  const place = event.placeName;
  return {
    time: part({ hour: 'numeric', minute: '2-digit' }),
    line: place
      ? t(event.placePrivate ? 'planCard.dayNear' : 'planCard.dayAt', { day, place })
      : day,
  };
}

// The page after joining (screen 4.5). It only repeats what the API says is true for this person now.

const CHARGED = ['captured', 'refund_pending', 'partially_refunded', 'refunded'];
const FAILED = ['hold_failed', 'capture_failed', 'released'];

/**
 * Whether "You're in" is true and nothing is left to do. A bank check to finish, or a card that
 * didn't go through, is on the event page, and so is everything about a plan that is over or off.
 */
export function confirmsJoin(event: PageEvent, mine: PagePayment | null, now: Date): boolean {
  if (event.viewer.role === 'host' || isCalledOff(event.status) || hasEnded(event, now)) {
    return false;
  }
  // The money has to be readable too: this page never leaves it out.
  if (event.price && !mine) return false;
  if (standingOf(event, mine) !== 'going') return false;
  return !mine || (!mine.action && !FAILED.includes(mine.paymentState ?? ''));
}

/** What has happened to the person's card, in the event page's words. */
export function moneyLine(event: PageEvent, mine: PagePayment): string {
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
export function leaveCost(event: PageEvent, mine: PagePayment | null, now: Date): string | null {
  if (!event.price || mine?.paymentChecking || !isJoinableNow(event, now)) return null;
  if (event.status === 'confirmed') return leavingLine(event, mine, now);
  const when = deadline(event.price.goNoGoAt, event.timezone, now);
  return when && t('joined.freeUntil', { when });
}
