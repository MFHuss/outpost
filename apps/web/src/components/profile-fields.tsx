'use client';

import {
  ComboBox,
  FieldError,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Tag,
  TagGroup,
  TagList,
} from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { CALGARY_NEIGHBOURHOODS } from '@outpost/validation';
import { Checkbox } from './fields';

const items = CALGARY_NEIGHBOURHOODS.map((name) => ({ id: name, name }));

/** Screen 1.6. A name from the list only; never an address. */
export function NeighbourhoodField({
  value,
  onChange,
  errorMessage,
}: {
  value: string;
  onChange: (v: string) => void;
  errorMessage?: string;
}) {
  return (
    <ComboBox
      defaultItems={items}
      selectedKey={value || null}
      onSelectionChange={(key) => onChange(key ? String(key) : '')}
      defaultInputValue={value}
      menuTrigger="focus"
      isInvalid={!!errorMessage}
      className="flex flex-col gap-1.5"
    >
      <Label className="text-sm font-semibold text-text">{t('onboarding.area.label')}</Label>
      <Input
        placeholder={t('onboarding.area.placeholder')}
        className="min-h-12 w-full rounded-md border-2 border-border-strong bg-surface px-4 text-base text-text outline-none data-[focused]:border-info data-[invalid]:border-danger"
      />
      <FieldError className="text-sm font-medium text-danger">{errorMessage}</FieldError>
      <Popover className="w-(--trigger-width) rounded-md bg-surface shadow-raised">
        <ListBox className="max-h-72 overflow-auto p-1 outline-none">
          {(item: { id: string; name: string }) => (
            <ListBoxItem
              id={item.id}
              className="cursor-pointer rounded-sm px-3 py-2 text-text outline-none data-[focused]:bg-surface-muted data-[selected]:font-semibold"
            >
              {item.name}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </ComboBox>
  );
}

export function NewToCityField({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <Checkbox isSelected={value} onChange={onChange}>
        {t('onboarding.area.newToCity')}
      </Checkbox>
      <p className="pl-9 text-sm text-text-muted">{t('onboarding.area.newToCityHelp')}</p>
    </div>
  );
}

type TagDto = Schemas['TagDto'];

/** Screen 1.7: public interests only (activities and life stage). */
export function InterestsPicker({
  tags,
  selected,
  onChange,
}: {
  tags: TagDto[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const clusters = tags.filter((tg) => tg.category === 'activity' && !tg.parentSlug);
  const groups = [
    ...clusters.map((c) => ({
      title: c.label,
      tags: tags.filter((tg) => tg.parentSlug === c.slug),
    })),
    { title: '', tags: tags.filter((tg) => tg.category === 'life_stage') },
  ].filter((g) => g.tags.length);

  return (
    <div className="flex flex-col gap-5">
      {groups.map((g) => {
        const ids = new Set(g.tags.map((tg) => tg.id));
        return (
          <TagGroup
            key={g.title || 'life-stage'}
            aria-label={g.title || t('onboarding.interests.title')}
            selectionMode="multiple"
            selectedKeys={selected.filter((id) => ids.has(id))}
            onSelectionChange={(keys) =>
              onChange([...selected.filter((id) => !ids.has(id)), ...[...keys].map(String)])
            }
            className="flex flex-col gap-2"
          >
            {g.title && <Label className="text-sm font-semibold text-text">{g.title}</Label>}
            <TagList className="flex flex-wrap gap-2">
              {g.tags.map((tg) => (
                <Tag
                  key={tg.id}
                  id={tg.id}
                  className="min-h-10 cursor-pointer rounded-md border-2 border-border-strong bg-surface px-4 py-1.5 text-sm font-medium text-text outline-hidden data-[focus-visible]:outline-solid data-[focus-visible]:outline-3 data-[focus-visible]:outline-info data-[selected]:border-accent data-[selected]:bg-accent-surface data-[selected]:text-accent-pressed"
                >
                  {tg.label}
                </Tag>
              ))}
            </TagList>
          </TagGroup>
        );
      })}
    </div>
  );
}
