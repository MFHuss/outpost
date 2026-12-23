'use client';

import { cardLabel, type SavedCard } from '@/components/payments/card-form';

/** "Visa ending 4242". Its own piece because the words live with the card form, in the browser. */
export function CardName({ card }: { card: Pick<SavedCard, 'brand' | 'last4'> }) {
  return <p className="text-sm text-text-muted">{cardLabel(card)}</p>;
}
