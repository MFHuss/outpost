'use client';

import { useState } from 'react';
import { t } from '@outpost/i18n';
import { ActionButton } from '@/components/action-button';
import { Button } from '@/components/button';
import { badgeStyles } from '@/components/chip-styles';
import { useKeepFocusInList } from '@/components/swap-focus';
import {
  CardForm,
  CardLine,
  cardLabel,
  type CardProvider,
  type SavedCard,
} from '@/components/payments/card-form';
import { makeDefaultCard, removeCard } from '../../../pay-actions';

export function PaymentMethods({
  cards,
  provider,
}: {
  cards: SavedCard[];
  provider: CardProvider;
}) {
  const [adding, setAdding] = useState(false);
  // Remove takes its own row away; keep focus in the list.
  const list = useKeepFocusInList<HTMLDivElement>(cards);
  return (
    <div ref={list} className="flex flex-col gap-4">
      {cards.length === 0 ? (
        <p data-list-empty tabIndex={-1} className="text-sm text-text-muted outline-none">
          {t('pay.methodsEmpty')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {cards.map((card) => (
            <li key={card.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <CardLine card={card} />
              <div className="flex flex-wrap items-center gap-x-5">
                {card.isDefault ? (
                  <span className={`${badgeStyles} bg-surface-muted text-text`}>
                    {t('pay.defaultCard')}
                  </span>
                ) : (
                  <ActionButton
                    action={makeDefaultCard}
                    args={[card.id]}
                    tone="quiet"
                    className="px-0"
                    // Starts with the words on the button, so saying them presses it (WCAG 2.5.3).
                    aria-label={`${t('pay.makeDefault')}: ${cardLabel(card)}`}
                  >
                    {t('pay.makeDefault')}
                  </ActionButton>
                )}
                <ActionButton
                  action={removeCard}
                  args={[card.id]}
                  tone="quiet"
                  className="px-0"
                  aria-label={t('pay.removeCardNamed', { card: cardLabel(card) })}
                  confirm={t('pay.removeConfirmNamed', { card: cardLabel(card) })}
                  confirmLabel={t('pay.removeCard')}
                  cancelLabel={t('common.cancel')}
                >
                  {t('pay.removeCard')}
                </ActionButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <CardForm
          provider={provider}
          onSaved={() => setAdding(false)}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <Button tone="secondary" className="self-start" onPress={() => setAdding(true)}>
          {t('pay.addCard')}
        </Button>
      )}
    </div>
  );
}
