'use client';

import { useActionState, useState, type ReactNode } from 'react';
import {
  ComboBox,
  FieldError,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Radio,
  RadioGroup,
  Tag,
  TagGroup,
  TagList,
  Text,
  TextArea,
  TextField,
} from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import {
  CALGARY_NEIGHBOURHOODS,
  COMMUNITY_DESCRIPTION_MAX,
  COMMUNITY_NAME_MAX,
} from '@outpost/validation';
import type { Result } from '@/app/(app)/social-actions';
import { Button } from '@/components/button';
import { ActionForm, ActionFormError } from '@/components/action-form';
import { PhotoUpload, type PhotoValue } from '@/components/photo-upload';

type TagDto = Schemas['TagDto'];

export interface CommunityFormValues {
  name: string;
  description: string;
  neighbourhood: string;
  tagIds: string[];
  joinPolicy: 'open' | 'request';
  memberListVisibility: 'public' | 'members' | 'hidden';
  chatLink: string;
  cover: PhotoValue | null;
}

const TAGS_MAX = 6;
const FOCUS = ['culture_heritage', 'faith', 'language', 'identity', 'life_stage', 'practice'];
const neighbourhoods = CALGARY_NEIGHBOURHOODS.map((name) => ({ id: name, name }));

const label = 'text-sm font-semibold text-text';
const help = 'text-sm text-text-muted';
const box =
  'w-full rounded-md border-2 border-border-strong bg-surface px-4 text-base text-text outline-none data-[focused]:border-info data-[invalid]:border-danger';
const errorText = 'text-sm font-medium text-danger';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-5 rounded-hand bg-surface p-5 shadow-card">
      <legend className="float-left mb-1 w-full text-xl font-bold text-text">{title}</legend>
      {children}
    </fieldset>
  );
}

function Choice({ value, title, body }: { value: string; title: string; body?: string }) {
  return (
    <Radio
      value={value}
      className="group flex cursor-pointer gap-3 rounded-md border-2 border-border p-3 data-[selected]:border-accent data-[focus-visible]:outline-3 data-[focus-visible]:outline-info"
    >
      <span
        aria-hidden
        className="mt-0.5 size-5 shrink-0 rounded-pill border-2 border-border-strong group-data-[selected]:border-6 group-data-[selected]:border-accent"
      />
      <span className="flex flex-col">
        <span className="font-semibold text-text">{title}</span>
        {body && <span className="text-sm text-text-muted">{body}</span>}
      </span>
    </Radio>
  );
}

function TagChoices({
  title,
  tags,
  selected,
  onChange,
}: {
  title: string;
  tags: TagDto[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  if (!tags.length) return null;
  const ids = new Set(tags.map((tg) => tg.id));
  return (
    <TagGroup
      selectionMode="multiple"
      selectedKeys={selected.filter((id) => ids.has(id))}
      onSelectionChange={(keys) =>
        onChange([...selected.filter((id) => !ids.has(id)), ...[...keys].map(String)])
      }
      className="flex flex-col gap-2"
    >
      <Label className={label}>{title}</Label>
      <TagList className="flex flex-wrap gap-2">
        {tags.map((tg) => (
          <Tag
            key={tg.id}
            id={tg.id}
            textValue={tg.label}
            className="min-h-9 cursor-pointer rounded-md border-2 border-border-strong bg-surface px-3 py-1 text-sm font-medium text-text outline-hidden data-[focus-visible]:outline-solid data-[focus-visible]:outline-3 data-[focus-visible]:outline-info data-[selected]:border-accent data-[selected]:bg-accent-surface data-[selected]:text-accent-pressed"
          >
            {tg.label}
          </Tag>
        ))}
      </TagList>
    </TagGroup>
  );
}

/** Screens 6.3 (create) and 6.4 (settings). */
export function CommunityForm({
  tags,
  initial,
  action,
  submitLabel,
  chatLinkHidden = false,
}: {
  tags: TagDto[];
  initial: CommunityFormValues;
  action: (state: Result, formData: FormData) => Promise<Result>;
  submitLabel: string;
  /** The stored link fails the registry check: members don't see it (ADR 0047). */
  chatLinkHidden?: boolean;
}) {
  const [v, setV] = useState(initial);
  const set = <K extends keyof CommunityFormValues>(k: K, value: CommunityFormValues[K]) =>
    setV((prev) => ({ ...prev, [k]: value }));
  const [state, submit, pending] = useActionState(action, {} as Result);
  const err = (k: string) => {
    const key = state.fieldErrors?.[k];
    return key ? tDynamic(key) : undefined;
  };

  const clusters = tags.filter((tg) => tg.category === 'activity' && !tg.parentSlug);
  const focus = tags.filter((tg) => FOCUS.includes(tg.category));
  const tagError =
    err('tagIds') ?? (v.tagIds.length > TAGS_MAX ? t('errors.community.tooManyTags') : undefined);
  const coverPending = v.cover?.status === 'pending';

  return (
    <ActionForm
      action={submit}
      state={state}
      validationBehavior="aria"
      className="flex flex-col gap-6"
    >
      {v.tagIds.map((id) => (
        <input key={id} type="hidden" name="tagIds" value={id} />
      ))}
      <input type="hidden" name="neighbourhood" value={v.neighbourhood} />
      <input type="hidden" name="joinPolicy" value={v.joinPolicy} />
      <input type="hidden" name="memberListVisibility" value={v.memberListVisibility} />
      <input
        type="hidden"
        name="coverMediaId"
        value={v.cover && v.cover.status !== 'rejected' ? v.cover.mediaId : ''}
      />

      <Section title={t('create.basics')}>
        <TextField
          name="name"
          value={v.name}
          onChange={(x) => set('name', x)}
          maxLength={COMMUNITY_NAME_MAX}
          isRequired
          isInvalid={!!err('name')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('community.nameLabel')}</Label>
          <Input placeholder={t('community.namePlaceholder')} className={`${box} min-h-12`} />
          <FieldError className={errorText}>{err('name')}</FieldError>
        </TextField>

        <TextField
          name="description"
          value={v.description}
          onChange={(x) => set('description', x)}
          maxLength={COMMUNITY_DESCRIPTION_MAX}
          isInvalid={!!err('description')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('community.descriptionLabel')}</Label>
          <TextArea rows={5} className={`${box} py-3`} />
          <Text slot="description" className={help}>
            {t('community.descriptionHelp')} ({v.description.length} / {COMMUNITY_DESCRIPTION_MAX})
          </Text>
          <FieldError className={errorText}>{err('description')}</FieldError>
        </TextField>

        <PhotoUpload
          purpose="community_cover"
          value={v.cover}
          onChange={(x) => set('cover', x)}
          label={t('community.coverLabel')}
          help={t('community.coverHelp')}
        />

        <ComboBox
          defaultItems={neighbourhoods}
          selectedKey={v.neighbourhood || null}
          onSelectionChange={(key) => set('neighbourhood', key ? String(key) : '')}
          defaultInputValue={v.neighbourhood}
          menuTrigger="focus"
          isInvalid={!!err('neighbourhood')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('community.neighbourhoodLabel')}</Label>
          <Input
            placeholder={t('onboarding.area.placeholder')}
            className={`${box} min-h-12`}
            onBlur={(e) => {
              if (!e.currentTarget.value) set('neighbourhood', '');
            }}
          />
          <FieldError className={errorText}>{err('neighbourhood')}</FieldError>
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
      </Section>

      <Section title={t('community.tagsLabel')}>
        {clusters.map((c) => (
          <TagChoices
            key={c.id}
            title={c.label}
            tags={tags.filter((tg) => tg.parentSlug === c.slug)}
            selected={v.tagIds}
            onChange={(ids) => set('tagIds', ids)}
          />
        ))}
        <TagChoices
          title={t('create.tagGroupFocus')}
          tags={focus}
          selected={v.tagIds}
          onChange={(ids) => set('tagIds', ids)}
        />
        {focus.length > 0 && <p className={`${help} -mt-3`}>{t('create.tagGroupFocusHelp')}</p>}
        {tagError && (
          <p role="alert" className={errorText}>
            {tagError}
          </p>
        )}
      </Section>

      <Section title={t('community.joinLabel')}>
        <RadioGroup
          aria-label={t('community.joinLabel')}
          value={v.joinPolicy}
          onChange={(x) => set('joinPolicy', x as CommunityFormValues['joinPolicy'])}
          className="flex flex-col gap-2"
        >
          <Choice value="open" title={t('community.joinOpen')} body={t('community.joinOpenHelp')} />
          <Choice
            value="request"
            title={t('community.joinRequest')}
            body={t('community.joinRequestHelp')}
          />
        </RadioGroup>

        <RadioGroup
          value={v.memberListVisibility}
          onChange={(x) =>
            set('memberListVisibility', x as CommunityFormValues['memberListVisibility'])
          }
          className="flex flex-col gap-2"
        >
          <Label className={label}>{t('community.listLabel')}</Label>
          <Choice value="public" title={t('community.listPublic')} />
          <Choice value="members" title={t('community.listMembers')} />
          <Choice
            value="hidden"
            title={t('community.listHidden')}
            body={t('community.listHiddenHelp')}
          />
        </RadioGroup>

        <TextField
          name="chatLink"
          type="url"
          value={v.chatLink}
          onChange={(x) => set('chatLink', x)}
          maxLength={300}
          isInvalid={!!err('chatLink')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('community.chatLabel')}</Label>
          <Input placeholder="https://chat.whatsapp.com/…" className={`${box} min-h-12`} />
          <Text slot="description" className={help}>
            {t('community.chatHelp')}
          </Text>
          <FieldError className={errorText}>{err('chatLink')}</FieldError>
        </TextField>
        <input type="hidden" name="chatLinkOriginal" value={initial.chatLink} />
        {chatLinkHidden && v.chatLink === initial.chatLink && (
          <p role="status" className="rounded-md bg-surface-muted px-4 py-3 text-sm text-text">
            {t('community.chatHidden')}
          </p>
        )}
      </Section>

      <ActionFormError state={state} />
      <Button
        type="submit"
        size="lg"
        className="self-start"
        isDisabled={pending || coverPending || v.tagIds.length > TAGS_MAX}
      >
        {submitLabel}
      </Button>
    </ActionForm>
  );
}
