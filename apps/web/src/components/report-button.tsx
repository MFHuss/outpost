'use client';

import { useActionState, useState } from 'react';
import { Form, Label, Radio, RadioGroup, TextArea, TextField } from 'react-aria-components';
import { Flag } from '@phosphor-icons/react';
import { t, tDynamic, type MessageKey } from '@outpost/i18n';
import { sendReport, type Result } from '@/app/(app)/social-actions';
import { Button } from './button';
import { FormError } from './fields';

const REASONS = ['safety', 'hate', 'harassment', 'fraud', 'spam', 'tag_misuse', 'other'] as const;

/** Screen 10.1: reason, optional details, confirmation. Reachable from any person, event or community. */
export function ReportButton({
  targetType,
  targetId,
  label,
}: {
  targetType: 'user' | 'event' | 'community' | 'announcement';
  targetId: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    sendReport.bind(null, { targetType, targetId }),
    {} as Result,
  );

  if (state.done) {
    return (
      <p
        role="status"
        className="rounded-hand bg-surface-muted px-4 py-3 shadow-card text-sm text-text"
      >
        {t('report.sent')}
      </p>
    );
  }
  if (!open) {
    return (
      <Button
        tone="quiet"
        className="self-start px-0 text-text-muted"
        onPress={() => setOpen(true)}
      >
        <Flag aria-hidden className="size-4" />
        {label}
      </Button>
    );
  }
  return (
    <Form action={action} className="flex flex-col gap-4 rounded-hand bg-surface p-5 shadow-card">
      <p className="text-lg font-bold text-text">{t('report.title')}</p>
      <p className="text-sm text-text-muted">{t('report.body')}</p>
      <FormError message={state.error && tDynamic(state.error)} />
      <RadioGroup name="reason" isRequired className="flex flex-col gap-2">
        <Label className="text-sm font-semibold text-text">{t('report.reasonLabel')}</Label>
        {REASONS.map((r) => (
          <Radio
            key={r}
            value={r}
            className="group flex min-h-10 cursor-pointer items-center gap-3 text-sm text-text"
          >
            <span
              aria-hidden
              className="size-5 shrink-0 rounded-pill border-2 border-border-strong group-data-[selected]:border-6 group-data-[selected]:border-accent group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-info"
            />
            {t(`report.${r}` as MessageKey)}
          </Radio>
        ))}
      </RadioGroup>
      <TextField name="details" maxLength={1000} className="flex flex-col gap-1.5">
        <Label className="text-sm font-semibold text-text">{t('report.detailsLabel')}</Label>
        <TextArea
          rows={3}
          className="w-full rounded-md border-2 border-border-strong bg-surface px-4 py-3 text-base text-text outline-none data-[focused]:border-info"
        />
      </TextField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" isDisabled={pending}>
          {t('report.send')}
        </Button>
        <Button tone="quiet" onPress={() => setOpen(false)}>
          {t('report.cancel')}
        </Button>
      </div>
    </Form>
  );
}
