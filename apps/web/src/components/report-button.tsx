'use client';

import { useActionState, useId, useState } from 'react';
import { FieldError, Label, Radio, RadioGroup, TextArea, TextField } from 'react-aria-components';
import { Flag } from '@phosphor-icons/react';
import { t, type MessageKey } from '@outpost/i18n';
import { sendReport, type Result } from '@/app/(app)/social-actions';
import { ActionForm, ActionFormError } from './action-form';
import { Button } from './button';
import { useSwapFocus } from './swap-focus';

const REASONS = ['safety', 'hate', 'harassment', 'fraud', 'spam', 'tag_misuse', 'other'] as const;
type Reason = (typeof REASONS)[number] | 'photo_consent';

/** "Shows someone who didn't agree" is for photos and events only (the API refuses it elsewhere). */
export function reasonsFor(targetType: string): readonly Reason[] {
  return targetType === 'recap' || targetType === 'event' ? ['photo_consent', ...REASONS] : REASONS;
}

/** Screen 10.1: reason, optional details, confirmation. Reachable from any person, event, community or photo. */
export function ReportButton({
  targetType,
  targetId,
  label,
  defaultReason,
}: {
  targetType: 'user' | 'event' | 'community' | 'announcement' | 'recap';
  targetId: string;
  label: string;
  /** Chosen when the form opens, e.g. "Shows someone who didn't agree" from a photo gallery. */
  defaultReason?: Reason;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    sendReport.bind(null, { targetType, targetId }),
    {} as Result,
  );
  const { trigger, panel } = useSwapFocus<HTMLParagraphElement>(open);
  const titleId = useId();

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
        ref={trigger}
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
    <ActionForm
      action={action}
      state={state}
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-hand bg-surface p-5 shadow-card"
    >
      <p ref={panel} id={titleId} tabIndex={-1} className="text-lg font-bold text-text">
        {t('report.title')}
      </p>
      <p className="text-sm text-text-muted">{t('report.body')}</p>
      <RadioGroup
        name="reason"
        isRequired
        defaultValue={defaultReason}
        className="flex flex-col gap-2"
      >
        <Label className="text-sm font-semibold text-text">{t('report.reasonLabel')}</Label>
        {reasonsFor(targetType).map((r) => (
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
        {/* React Aria stops the browser's bubble, so the reason has to be said here. */}
        <FieldError className="text-sm font-medium text-danger">
          {t('report.reasonRequired')}
        </FieldError>
      </RadioGroup>
      <TextField name="details" maxLength={1000} className="flex flex-col gap-1.5">
        <Label className="text-sm font-semibold text-text">{t('report.detailsLabel')}</Label>
        <TextArea
          rows={3}
          className="w-full rounded-md border-2 border-border-strong bg-surface px-4 py-3 text-base text-text outline-none data-[focused]:border-info"
        />
      </TextField>
      <ActionFormError state={state} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" isDisabled={pending}>
          {t('report.send')}
        </Button>
        <Button tone="quiet" onPress={() => setOpen(false)}>
          {t('report.cancel')}
        </Button>
      </div>
    </ActionForm>
  );
}
