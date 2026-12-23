'use client';

import type { ReactNode } from 'react';
import {
  Checkbox as AriaCheckbox,
  DateField as AriaDateField,
  DateInput,
  DateSegment,
  FieldError,
  Input,
  Label,
  Text,
  TextField as AriaTextField,
  type CheckboxProps,
  type DateFieldProps,
  type DateValue,
  type TextFieldProps,
} from 'react-aria-components';
import { Check } from '@phosphor-icons/react/dist/ssr';

const labelClass = 'text-sm font-semibold text-text';
const helpClass = 'text-sm text-text-muted';
const errorClass = 'text-sm font-medium text-danger';
const boxClass = [
  'min-h-12 w-full rounded-md border-[1.5px] border-border-strong bg-surface-raised px-4 text-base text-text',
  'outline-none transition-colors',
  'data-[focused]:border-info data-[focus-within]:border-info',
  'data-[invalid]:border-danger',
].join(' ');
/**
 * For every NumberField that takes whole numbers (spots, hours). Without it React Aria
 * allows decimals, and asks Android for another keyboard than the one in the server's
 * HTML (inputMode), which React reports as a hydration mismatch.
 */
export const wholeNumber: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };
/**
 * One part of a date or time (day, month, hour). The invisible ::after makes the tap
 * target as tall as the field without changing how the part looks.
 */
export const segmentClass = [
  "relative rounded-sm px-0.5 tabular-nums outline-none after:absolute after:inset-x-0 after:-inset-y-2.5 after:content-['']",
  'data-[focused]:bg-accent-surface data-[placeholder]:text-text-muted',
].join(' ');

/**
 * Server-side errors come from the parent <Form validationErrors={...}>, keyed by
 * field name. React Aria shows them in FieldError and clears one as soon as the
 * person edits that field, so the form can be submitted again.
 */
interface FieldExtras {
  label: string;
  description?: string;
}

export function TextField({
  label,
  description,
  ...props
}: TextFieldProps & FieldExtras & { autoComplete?: string }) {
  return (
    <AriaTextField {...props} className="flex flex-col gap-1.5">
      <Label className={labelClass}>{label}</Label>
      <Input className={boxClass} />
      {description && (
        <Text slot="description" className={helpClass}>
          {description}
        </Text>
      )}
      <FieldError className={errorClass} />
    </AriaTextField>
  );
}

/**
 * Segmented date input (day, month, year typed separately). Easier than a
 * calendar picker for a birthday decades back, and screen-reader friendly.
 */
export function DateField<T extends DateValue>({
  label,
  description,
  ...props
}: DateFieldProps<T> & FieldExtras) {
  return (
    <AriaDateField {...props} className="flex flex-col gap-1.5">
      <Label className={labelClass}>{label}</Label>
      <DateInput className={`${boxClass} flex flex-wrap items-center gap-1`}>
        {(segment) => <DateSegment segment={segment} className={segmentClass} />}
      </DateInput>
      {description && (
        <Text slot="description" className={helpClass}>
          {description}
        </Text>
      )}
      <FieldError className={errorClass} />
    </AriaDateField>
  );
}

export function Checkbox({ children, ...props }: CheckboxProps & { children: ReactNode }) {
  return (
    <AriaCheckbox
      {...props}
      className="group flex min-h-11 cursor-pointer items-start gap-3 text-base"
    >
      <span
        aria-hidden
        className={[
          'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm border-[1.5px] border-border-strong bg-surface-raised',
          'group-data-[selected]:border-accent group-data-[selected]:bg-accent',
          'group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-offset-2 group-data-[focus-visible]:outline-info',
        ].join(' ')}
      >
        <Check
          weight="bold"
          className="size-4 text-on-accent opacity-0 group-data-[selected]:opacity-100"
        />
      </span>
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </AriaCheckbox>
  );
}

/** Translates a map of field name to i18n key, for <Form validationErrors>. */
export function translateErrors(
  errors: Record<string, string> | undefined,
  translate: (key: string) => string,
): Record<string, string> {
  return Object.fromEntries(Object.entries(errors ?? {}).map(([k, v]) => [k, translate(v)]));
}

export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-md bg-danger-surface px-4 py-3 text-sm font-medium text-danger"
    >
      {message}
    </p>
  );
}
