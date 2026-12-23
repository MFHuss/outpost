'use client';

import { Tag } from 'react-aria-components';
import { Check } from '@phosphor-icons/react';

/**
 * A tag you pick in a form (a TagGroup with selection on). The chosen ones get a
 * check as well as the colour, so the choice does not rest on colour alone.
 */
export function ChoiceTag({ id, label }: { id: string; label: string }) {
  return (
    <Tag
      id={id}
      textValue={label}
      className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-pill border-[1.5px] border-border-strong bg-surface-raised px-4 py-1 text-sm font-medium text-text outline-none data-[focus-visible]:outline-solid data-[focus-visible]:outline-3 data-[focus-visible]:outline-info data-[selected]:border-accent data-[selected]:bg-accent-surface data-[selected]:text-accent-pressed"
    >
      {({ isSelected }) => (
        <>
          {isSelected && <Check aria-hidden weight="bold" className="size-4 shrink-0" />}
          {label}
        </>
      )}
    </Tag>
  );
}
