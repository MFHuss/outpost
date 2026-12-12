// What the paid-event panel shows and does, as plain functions so the rules are unit-tested.
// Mirrors apps/mobile/src/lib/paid-state.ts: the two screens say the same things for the same
// state, and the shared wording lives in @outpost/i18n (pay.*).
import type { Schemas } from '@outpost/api-client';

type Mine = Schemas['MyPaymentDto'];

/**
 * The card to pay with: the one picked just now, else the one used on the last try, else the
 * default, else the first. Only ever an id that is in `cards`, so a card that was removed since
 * the last attempt is never pre-chosen or submitted.
 */
export function chosenCard(
  cards: readonly { id: string; isDefault?: boolean }[],
  picked?: string,
  lastUsed?: string | null,
): string | undefined {
  const has = (id?: string | null) => (id && cards.some((c) => c.id === id) ? id : undefined);
  return has(picked) ?? has(lastUsed) ?? cards.find((c) => c.isDefault)?.id ?? cards[0]?.id;
}

/** What the button charges. Going: the price frozen at commit. Otherwise what joining charges now. */
export function joinAmountCents(
  mine: Pick<Mine, 'status' | 'amountCents' | 'joinPriceCents'>,
  price: { allInCents: number },
): number {
  const joinNow = mine.joinPriceCents ?? price.allInCents;
  return mine.status === 'going' ? (mine.amountCents ?? joinNow) : joinNow;
}

/**
 * What the commit view says and what its button does. On a confirmed event (the API's own
 * status, the same one that decides the charge) the card is charged as soon as a spot is taken,
 * so "no charge unless it happens" and a go/no-go date in the past would be false. Joining a
 * full event only waitlists the person: nothing is charged until an offer is taken.
 */
export function commitView(i: {
  eventStatus: string;
  mine: Pick<Mine, 'status' | 'amountCents' | 'joinPriceCents'>;
  price: { allInCents: number };
  spots: { taken: number; max: number };
}): { amountCents: number; chargesNow: boolean; feePaid: boolean; waitlist: boolean } {
  const amountCents = joinAmountCents(i.mine, i.price);
  return {
    amountCents,
    chargesNow: i.eventStatus === 'confirmed',
    // Rejoining after leaving: the fee paid the first time is not charged again (payments.md).
    feePaid: (i.mine.joinPriceCents ?? i.price.allInCents) < i.price.allInCents,
    waitlist: i.spots.taken >= i.spots.max,
  };
}

/**
 * Whether "Join the waitlist" may go on: only if the event is still full once the numbers are
 * read again. If a spot opened, the button now means "count me in for $X", so the tap shows
 * that instead of charging.
 */
export function stillFull(spots: { taken: number; max: number } | undefined): boolean {
  return !spots || spots.taken >= spots.max;
}
