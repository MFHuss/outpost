'use client';

import { useState } from 'react';
import { t } from '@outpost/i18n';
import { ActionButton } from '@/components/action-button';
import { Button } from '@/components/button';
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
              <div className="flex flex-wrap items-center gap-2">
                {card.isDefault ? (
                  <span className="rounded-sm bg-surface-muted px-2 py-0.5 text-sm font-semibold text-text">
                    {t('pay.defaultCard')}
                  </span>
                ) : (
                  <ActionButton
                    action={makeDefaultCard}
                    args={[card.id]}
                    tone="quiet"
                    aria-label={t('pay.makeDefaultNamed', { card: cardLabel(card) })}
                  >
                    {t('pay.makeDefault')}
                  </ActionButton>
                )}
                <ActionButton
                  action={removeCard}
                  args={[card.id]}
                  tone="quiet"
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
