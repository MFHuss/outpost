'use client';

import { useActionState } from 'react';
import { Label, Radio, RadioGroup } from 'react-aria-components';
import { t, tDynamic, type MessageKey } from '@outpost/i18n';
import { requestTag, type Result } from '@/app/(app)/social-actions';
import { ActionForm } from './action-form';
import { Button } from './button';
import { FormError, TextField } from './fields';

const CATEGORIES = [
  'activity',
  'culture_heritage',
  'faith',
  'language',
  'identity',
  'life_stage',
  'inclusion',
  'practice',
] as const;

/**
 * Hosts (and anyone signed in) suggest a tag that isn't on the managed list
 * (identity-communities.md). Outpost reviews it in the admin console (11.6).
 */
export function TagRequestForm() {
  const [state, action, pending] = useActionState(requestTag, {} as Result);

  if (state.done) {
    return (
      <p
        role="status"
        className="rounded-hand bg-surface-muted px-4 py-3 shadow-card text-sm text-text"
      >
        {t('tagRequest.sent')}
      </p>
    );
  }

  return (
    <ActionForm action={action} state={state} className="flex flex-col gap-4">
      <FormError message={state.error && tDynamic(state.error)} />
      <TextField
        name="label"
        label={t('tagRequest.label')}
        description={t('tagRequest.labelHelp')}
        isRequired
        minLength={2}
        maxLength={60}
        validate={(v) => (v.trim().length < 2 ? t('tagRequest.labelLength') : null)}
      />
      <RadioGroup
        name="category"
        defaultValue="activity"
        isRequired
        className="flex flex-col gap-2"
      >
        <Label className="text-sm font-semibold text-text">{t('tagRequest.categoryLabel')}</Label>
        {CATEGORIES.map((c) => (
          <Radio
            key={c}
            value={c}
            className="group flex min-h-10 cursor-pointer items-center gap-3 text-sm text-text"
          >
            <span
              aria-hidden
              className="size-5 shrink-0 rounded-pill border-2 border-border-strong group-data-[selected]:border-6 group-data-[selected]:border-accent group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-info"
            />
            {t(`tagRequest.category.${c}` as MessageKey)}
          </Radio>
        ))}
      </RadioGroup>
      <Button type="submit" tone="secondary" isDisabled={pending} className="self-start">
        {t('tagRequest.send')}
      </Button>
    </ActionForm>
  );
}
