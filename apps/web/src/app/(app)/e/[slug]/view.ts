// What the event page says around the join panels, as plain functions so the rules are
// unit-tested. The panels decide what a person can do; nothing here changes that.
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { isCalledOff, isJoinableNow, isOverStatus, showsNoChargeNotice } from '@/lib/event-status';
import { deadline, eventDayTime } from '@/lib/format';
import { money, shortMoney } from '@/lib/money';
import { joinAmountCents } from '@/lib/paid-state';

export type EventDetail = Schemas['EventDetailDto'];
export type MyPayment = Schemas['MyPaymentDto'];

export interface Viewer {
  kind: 'visitor' | 'settingUp' | 'member';
  /** Where a member stands on a paid event. Null when it's free, or when it could not be read. */
  mine: MyPayment | null;
}

type Standing = 'none' | 'going' | 'waitlisted' | 'requested' | 'declined';

/** Where this person stands now. A spot they gave up is no spot. */
export function standingOf(event: EventDetail, mine: MyPayment | null): Standing {
  const status = mine ? mine.status : event.viewer.participationStatus;
  return status === 'going' ||
    status === 'waitlisted' ||
    status === 'requested' ||
    status === 'declined'
    ? status
    : 'none';
}

const isHosting = (event: EventDetail) => event.viewer.role === 'host';

/** Reads an invite-only plan they are not in, without the invite: what joining does isn't theirs. */
const lacksInvite = (event: EventDetail, mine: MyPayment | null) =>
  event.joinNeedsInvite && standingOf(event, mine) === 'none';

/**
 * The all-in price as this person would pay it, or did: someone rejoining after go/no-go already
 * paid the Outpost fee. The plan's own price for everyone else, and once joining is over.
 */
export function priceCents(event: EventDetail, mine: MyPayment | null, now: Date): number | null {
  if (!event.price) return null;
  const theirs =
    mine && (mine.status === 'going' || (isJoinableNow(event, now) && !lacksInvite(event, mine)));
  return theirs ? joinAmountCents(mine) : event.price.allInCents;
}

/** Over by its status, or by the clock before the job that completes it has run. */
export function hasEnded(event: Pick<EventDetail, 'status' | 'endsAt'>, now: Date): boolean {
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
export function decisionLine(event: EventDetail, now: Date): CountLine | null {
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
export function countLines(event: EventDetail, mine: MyPayment | null, now: Date): CountLine[] {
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
 * "You won't be charged unless it happens" is a promise to a guest, while the event is open. It
 * is left out while a payment of theirs is still being checked: nobody knows yet.
 */
export function promisesNoCharge(event: EventDetail, mine: MyPayment | null, now: Date): boolean {
  return (
    !!event.price &&
    !isHosting(event) &&
    !lacksInvite(event, mine) &&
    !mine?.paymentChecking &&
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
export function timelineSteps(event: EventDetail, viewer: Viewer, now: Date): Step[] {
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

  if (undecided && canJoin && !isHosting(event) && standing === 'none' && !mine?.paymentChecking) {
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
export function priceText(event: EventDetail, mine: MyPayment | null, now: Date): string {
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
  event: EventDetail,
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
        : mine?.paymentChecking
          ? t('event.spots', { count: spots.taken, max: spots.max })
          : t('pay.noChargeUnless'),
    label: t(full ? 'pay.joinWaitlist' : 'event.commit'),
  };
}

/** What leaving costs, for a guest of a paid event that has not started. */
export function leavingLine(event: EventDetail, mine: MyPayment | null, now: Date): string | null {
  const { price } = event;
  if (!price || isHosting(event) || !isJoinableNow(event, now)) return null;
  if (lacksInvite(event, mine)) return null;
  const policy = t(`pay.policy_${price.refundPolicy}`);
  if (event.status === 'confirmed') {
    return `${t('pay.policyLabel')}: ${policy}. ${t('pay.feeNotRefunded')}`;
  }
  const when = deadline(price.goNoGoAt, event.timezone, now);
  return when
    ? `${t('eventPage.leaveFree', { when })} ${t('eventPage.leaveAfter', { policy })}`
    : null;
}

/** The start time and the day, for the block that stands in for a missing photo. */
export function noPhotoText(event: EventDetail): { time: string; line: string } {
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
