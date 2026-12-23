'use client';

import { useActionState, useState } from 'react';
import { Label, Radio, RadioGroup } from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic, type MessageKey } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { ActionButton } from '@/components/action-button';
import { ActionForm } from '@/components/action-form';
import { paperStyles } from '@/components/surfaces';
import { Button } from '@/components/button';
import { FormError, TextField } from '@/components/fields';
import { clearOpenToPlans, setOpenToPlans, type Result } from '../../social-actions';

type Choice = 'today' | 'tomorrow' | 'weekend' | 'week';
const CHOICES: Choice[] = ['today', 'tomorrow', 'weekend', 'week'];

/** End of a local day, `days` from today. */
function endOfDay(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(23, 59, 0, 0);
  return d;
}

/** The API accepts up to 7 days ahead, so "a week" stops a few minutes short. */
function untilFor(choice: Choice): string {
  switch (choice) {
    case 'today':
      return endOfDay(0).toISOString();
    case 'tomorrow':
      return endOfDay(1).toISOString();
    case 'weekend':
      return endOfDay((7 - new Date().getDay()) % 7).toISOString();
    case 'week':
      return new Date(Date.now() + 7 * 86_400_000 - 10 * 60_000).toISOString();
  }
}

const WHEN: Intl.DateTimeFormatOptions = {
  weekday: 'long',
  hour: 'numeric',
  minute: '2-digit',
};

export function OpenToPlansForm({ current }: { current: Schemas['OpenToPlansDto'] | null }) {
  const [state, action, pending] = useActionState(setOpenToPlans, {} as Result);
  const [choice, setChoice] = useState<Choice>('weekend');
  const [text, setText] = useState(current?.text ?? '');

  return (
    <div className="flex flex-col gap-6">
      {current && (
        <section className={paperStyles('note', 'flex flex-col gap-3 p-5')}>
          <p className="font-semibold wrap-anywhere text-text">
            {t('openToPlans.yours', { text: current.text })}
          </p>
          <p className="text-sm text-text">
            {t('openToPlans.showingUntil', {
              when: formatInZone(current.until, 'America/Edmonton', WHEN),
            })}
          </p>
          <ActionButton action={clearOpenToPlans} args={[]} tone="secondary" className="self-start">
            {t('openToPlans.clear')}
          </ActionButton>
        </section>
      )}

      <ActionForm
        state={state}
        action={(formData) => {
          // Worked out at submit time so a page left open doesn't send a past time.
          formData.set('until', untilFor(choice));
          return action(formData);
        }}
        className={paperStyles('paper', 'flex flex-col gap-5 p-5')}
      >
        {state.done && !state.error && (
          <p
            role="status"
            className="rounded-md bg-success-surface px-4 py-3 font-semibold text-success"
          >
            {t('you.saved')}
          </p>
        )}
        <FormError message={state.error && tDynamic(state.error)} />
        <TextField
          name="text"
          label={t('openToPlans.label')}
          description={t('openToPlans.placeholder')}
          value={text}
          onChange={setText}
          maxLength={120}
          isRequired
        />
        <RadioGroup
          value={choice}
          onChange={(v) => setChoice(v as Choice)}
          className="flex flex-col gap-2"
        >
          <Label className="text-sm font-semibold text-text">{t('openToPlans.until')}</Label>
          {CHOICES.map((c) => (
            <Radio
              key={c}
              value={c}
              className="group flex min-h-11 cursor-pointer items-center gap-3 text-base text-text"
            >
              <span
                aria-hidden
                className="size-5 shrink-0 rounded-pill border-2 border-border-strong group-data-[selected]:border-6 group-data-[selected]:border-accent group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-info"
              />
              {t(`openToPlans.${c}` as MessageKey)}
            </Radio>
          ))}
        </RadioGroup>
        <Button type="submit" isDisabled={pending || !text.trim()} className="self-start">
          {t('openToPlans.save')}
        </Button>
      </ActionForm>
    </div>
  );
}
