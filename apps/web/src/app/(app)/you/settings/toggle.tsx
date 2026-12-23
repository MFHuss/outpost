'use client';

import type { ReactNode } from 'react';
import { Switch } from 'react-aria-components';

/** A labelled on/off switch for settings rows; saves happen in the parent. */
export function Toggle({
  isSelected,
  onChange,
  isDisabled,
  children,
}: {
  isSelected: boolean;
  onChange: (on: boolean) => void;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Switch
      isSelected={isSelected}
      onChange={onChange}
      isDisabled={isDisabled}
      className="group flex min-h-11 cursor-pointer items-center justify-between gap-4 text-base text-text data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50"
    >
      <span className="min-w-0 wrap-anywhere">{children}</span>
      <span
        aria-hidden
        className="flex h-7 w-12 shrink-0 items-center rounded-pill bg-border-strong p-0.5 transition-colors group-data-[selected]:bg-accent group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-offset-2 group-data-[focus-visible]:outline-info"
      >
        <span className="size-6 rounded-pill bg-surface transition-transform group-data-[selected]:translate-x-5" />
      </span>
    </Switch>
  );
}
