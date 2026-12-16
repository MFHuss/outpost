'use client';

import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  DateField,
  DateInput,
  DateSegment,
  FieldError,
  Input,
  Label,
  NumberField,
  Radio,
  RadioGroup,
  Switch,
  Tag,
  TagGroup,
  TagList,
  Text,
  TextArea,
  TextField,
  TimeField,
} from 'react-aria-components';
import { parseDate, parseTime, type CalendarDate, type Time } from '@internationalized/date';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { EVENT_TAGS_MAX } from '@outpost/validation';
import { Button } from '@/components/button';
import { ClientOnly } from '@/components/client-only';
import { ActionForm, ActionFormError } from '@/components/action-form';
import { PhotoUpload, type PhotoValue } from '@/components/photo-upload';
import { VenuePicker, type PickedVenue } from '@/components/venue-picker';
import { money } from '@/lib/money';
import type { EventFormState } from './actions';
import { centsFrom } from './price';

type TagDto = Schemas['TagDto'];

export interface EventFormValues {
  title: string;
  description: string;
  tagIds: string[];
  date: CalendarDate | null;
  time: Time | null;
  durationMinutes: number;
  repeat: 'none' | 'weekly' | 'biweekly';
  venue: PickedVenue | null;
  /** Held at the host's own address (ADR 0019). */
  privateMode: boolean;
  privateAddress: string;
  /** A neighbourhood or nearby landmark: only its name and a rounded point are public. */
  area: PickedVenue | null;
  minSpots: number;
  maxSpots: number;
  visibility: 'open' | 'approval' | 'invite_link';
  locationReveal: 'public' | 'after_approval';
  cover: PhotoValue | null;
  /** Empty for "just me". */
  communityId: string;
  guestsCanInvite: boolean;
  /** Screen 5.4. Dollars as typed; empty means a free event. */
  price: string;
  refundPolicy: 'none' | 'half' | 'full_until_48h';
  goNoGoHoursBefore: number;
}

/** What the price section needs to know (screen 5.4). Absent: payments are off. */
export interface PaymentsSetup {
  serviceFeeBps: number;
  /** A payout account that can take charges (screen 9.6). */
  payoutsReady: boolean;
  /** Published paid events can't change price, policy or decision time. */
  locked: boolean;
}

/** A community the viewer hosts, which they can post the event under. */
export interface HostedCommunity {
  id: string;
  name: string;
}

/** What a server component can pass in: plain strings for the date and time. */
export type EventFormInitial = Omit<EventFormValues, 'date' | 'time'> & {
  /** YYYY-MM-DD in Calgary time, or empty. */
  date: string;
  /** HH:MM in Calgary time, or empty. */
  time: string;
};

type Action = (state: EventFormState, formData: FormData) => Promise<EventFormState>;

const DURATIONS = [30, 60, 90, 120, 180, 240, 360, 480];

const label = 'text-sm font-semibold text-text';
const help = 'text-sm text-text-muted';
const box =
  'w-full rounded-md border-2 border-border-strong bg-surface px-4 text-base text-text outline-none data-[focused]:border-info data-[focus-within]:border-info data-[invalid]:border-danger';
/** For plain <select>s, which never get React Aria's data-focused or data-invalid. */
const nativeFocus = 'focus:border-info aria-[invalid=true]:border-danger';
const errorText = 'text-sm font-medium text-danger';

/**
 * A message that came back in the address (a failed publish). It sits at the top,
 * where the person lands, and takes focus so a screen reader reads it first.
 */
function CarriedError({ message }: { message: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <p
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="rounded-md bg-danger-surface px-4 py-3 text-sm font-medium text-danger outline-none"
    >
      {message}
    </p>
  );
}

function durationLabel(m: number) {
  return m < 60
    ? t('create.durationMinutes', { count: m })
    : t('create.duration', { count: m / 60 });
}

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

function TagPicker({
  title,
  help: helpText,
  tags,
  selected,
  onChange,
}: {
  title: string;
  help?: string;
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
      onSelectionChange={(keys) => {
        const inGroup = new Set([...keys].map(String));
        const others = selected.filter((id) => !ids.has(id));
        onChange([...others, ...inGroup]);
      }}
      className="flex flex-col gap-2"
    >
      <Label className={label}>{title}</Label>
      {helpText && (
        <Text slot="description" className={help}>
          {helpText}
        </Text>
      )}
      <TagList className="flex flex-wrap gap-2">
        {tags.map((tg) => (
          <Tag
            key={tg.id}
            id={tg.id}
            textValue={tg.label}
            className="min-h-9 cursor-pointer rounded-md border-2 border-border-strong bg-surface px-3 py-1 text-sm font-medium text-text outline-none data-[focus-visible]:outline-solid data-[focus-visible]:outline-3 data-[focus-visible]:outline-info data-[selected]:border-accent data-[selected]:bg-accent-surface data-[selected]:text-accent-pressed"
          >
            {tg.label}
          </Tag>
        ))}
      </TagList>
    </TagGroup>
  );
}

/** Every tag the host can pick, grouped the way the form shows them. */
export function TagFields({
  tags,
  selected,
  onChange,
}: {
  tags: TagDto[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const clusters = tags.filter((tg) => tg.category === 'activity' && !tg.parentSlug);
  const activities = (cluster: string) => tags.filter((tg) => tg.parentSlug === cluster);
  const inclusion = tags.filter((tg) => tg.category === 'inclusion');
  const focus = tags.filter((tg) =>
    ['culture_heritage', 'faith', 'language', 'identity', 'life_stage', 'practice'].includes(
      tg.category,
    ),
  );
  return (
    <>
      {clusters.map((c) => (
        <TagPicker
          key={c.id}
          title={c.label}
          tags={activities(c.slug)}
          selected={selected}
          onChange={(ids) => onChange(ids)}
        />
      ))}
      <TagPicker
        title={t('create.tagGroupInclusion')}
        tags={inclusion}
        selected={selected}
        onChange={(ids) => onChange(ids)}
      />
      <TagPicker
        title={t('create.tagGroupFocus')}
        help={t('create.tagGroupFocusHelp')}
        tags={focus}
        selected={selected}
        onChange={(ids) => onChange(ids)}
      />
    </>
  );
}

/** Screen 5.4: price per person, the all-in preview, refund policy and payouts. */
function PriceSection({
  v,
  set,
  setup,
  err,
  mode,
  onPaid,
}: {
  v: EventFormValues;
  set: <K extends keyof EventFormValues>(k: K, value: EventFormValues[K]) => void;
  setup: PaymentsSetup;
  err: (k: string) => string | undefined;
  mode: 'create' | 'edit';
  onPaid: () => void;
}) {
  const cents = centsFrom(v.price);
  const fee = Number.isNaN(cents) ? 0 : Math.round((cents * setup.serviceFeeBps) / 10_000);
  const paid = !Number.isNaN(cents) && cents > 0;
  return (
    <Section title={t('pay.createTitle')}>
      {setup.locked ? (
        <p className={help}>{t('pay.lockedAfterPublish')}</p>
      ) : (
        <TextField
          value={v.price}
          onChange={(x) => {
            set('price', x);
            if (centsFrom(x) > 0) onPaid();
          }}
          inputMode="decimal"
          isInvalid={Number.isNaN(cents) || !!err('priceCents')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('pay.priceLabel')}</Label>
          <Input className={`${box} min-h-12 max-w-48`} placeholder="0.00" />
          <Text slot="description" className={help}>
            {t('pay.priceHelp')}
          </Text>
          <FieldError className={errorText}>
            {Number.isNaN(cents)
              ? t('errors.event.priceUnreadable')
              : (err('priceCents') ?? t('errors.event.priceMin'))}
          </FieldError>
        </TextField>
      )}
      {paid && (
        <>
          <p className="font-body text-base font-semibold text-text" aria-live="polite">
            {t('pay.pricePreview', { allIn: money(cents + fee), price: money(cents) })}
          </p>
          <RadioGroup
            value={v.refundPolicy}
            onChange={(x) => set('refundPolicy', x as EventFormValues['refundPolicy'])}
            isDisabled={setup.locked}
            className="flex flex-col gap-2"
          >
            <Label className={label}>{t('pay.policyLabel')}</Label>
            <Choice value="full_until_48h" title={t('pay.policy_full_until_48h')} />
            <Choice value="half" title={t('pay.policy_half')} />
            <Choice value="none" title={t('pay.policy_none')} />
          </RadioGroup>
          <NumberField
            value={v.goNoGoHoursBefore}
            onChange={(n) => set('goNoGoHoursBefore', Number.isNaN(n) ? 48 : n)}
            minValue={2}
            maxValue={336}
            isDisabled={setup.locked}
            isInvalid={!!err('goNoGoHoursBefore')}
            className="flex flex-col gap-1.5"
          >
            <Label className={label}>{t('pay.goNoGoLabel')}</Label>
            <Input className={`${box} min-h-12 max-w-32`} />
            <Text slot="description" className={help}>
              {t('pay.goNoGoHelp')}
            </Text>
            <FieldError className={errorText}>{err('goNoGoHoursBefore')}</FieldError>
          </NumberField>
          <p className={help}>{t('pay.paidLimits')}</p>
          {!setup.payoutsReady && mode === 'create' && (
            <p className="rounded-hand bg-note px-4 py-3 text-sm text-text shadow-card">
              {t('pay.payoutNeeded')}{' '}
              {/* A new tab, so following it doesn't throw away the event being typed here. */}
              <a
                href="/you/settings/payouts"
                target="_blank"
                rel="noopener"
                className="font-semibold text-accent-pressed underline underline-offset-4"
              >
                {t('pay.setUpPayouts')}
              </a>
              {/* The link is its own sentence: "Set up payouts. It opens in a new tab." */}.{' '}
              {t('pay.payoutsNewTab')}
            </p>
          )}
        </>
      )}
    </Section>
  );
}

export function EventForm({
  tags,
  communities,
  initial,
  action,
  publishAction,
  mode,
  initialError,
  payments,
}: {
  tags: TagDto[];
  communities: HostedCommunity[];
  initial: EventFormInitial;
  /** Create: save a draft. Edit: save changes. */
  action: Action;
  /** Create only: save and publish. */
  publishAction?: Action;
  mode: 'create' | 'edit';
  initialError?: string;
  payments?: PaymentsSetup;
}) {
  const [v, setV] = useState<EventFormValues>(() => ({
    ...initial,
    date: initial.date ? parseDate(initial.date) : null,
    time: initial.time ? parseTime(initial.time) : null,
  }));
  const set = <K extends keyof EventFormValues>(k: K, value: EventFormValues[K]) =>
    setV((prev) => ({ ...prev, [k]: value }));
  // Guest invites default on for open events and off otherwise, until the host chooses.
  const [inviteTouched, setInviteTouched] = useState(mode === 'edit');
  const setVisibility = (visibility: EventFormValues['visibility']) =>
    setV((prev) => ({
      ...prev,
      visibility,
      guestsCanInvite: inviteTouched ? prev.guestsCanInvite : visibility === 'open',
    }));
  const [saveState, save, saving] = useActionState(action, {});
  const [publishState, publish, publishing] = useActionState(
    publishAction ?? (async (s: EventFormState) => s),
    {},
  );
  const state = publishState.error || publishState.fieldErrors ? publishState : saveState;
  const err = (k: string) => {
    const key = state.fieldErrors?.[k];
    return key ? tDynamic(key) : undefined;
  };
  const pending = saving || publishing;

  const tagError =
    err('tagIds') ?? (v.tagIds.length > EVENT_TAGS_MAX ? t('errors.event.tooManyTags') : undefined);

  return (
    <ActionForm state={state} validationBehavior="aria" className="flex flex-col gap-6">
      {initialError && <CarriedError message={tDynamic(initialError)} />}
      {/* Controlled values reach the server actions through these. */}
      {v.tagIds.map((id) => (
        <input key={id} type="hidden" name="tagIds" value={id} />
      ))}
      {v.privateMode ? (
        <>
          <input type="hidden" name="privateAddress" value={v.privateAddress} />
          <input type="hidden" name="areaName" value={v.area?.name ?? ''} />
          <input type="hidden" name="areaLat" value={v.area?.lat ?? ''} />
          <input type="hidden" name="areaLng" value={v.area?.lng ?? ''} />
        </>
      ) : (
        <input type="hidden" name="venueId" value={v.venue?.id ?? ''} />
      )}
      <input type="hidden" name="date" value={v.date?.toString() ?? ''} />
      <input type="hidden" name="time" value={v.time?.toString() ?? ''} />
      <input type="hidden" name="durationMinutes" value={v.durationMinutes} />
      <input type="hidden" name="repeat" value={v.repeat} />
      <input type="hidden" name="minSpots" value={v.minSpots} />
      <input type="hidden" name="maxSpots" value={v.maxSpots} />
      <input type="hidden" name="visibility" value={v.visibility} />
      <input type="hidden" name="locationReveal" value={v.locationReveal} />
      <input type="hidden" name="coverMediaId" value={v.cover?.mediaId ?? ''} />
      <input type="hidden" name="guestsCanInvite" value={String(v.guestsCanInvite)} />
      {communities.length > 0 && <input type="hidden" name="communityId" value={v.communityId} />}
      {payments && !payments.locked && (
        <>
          <input type="hidden" name="price" value={v.price} />
          <input type="hidden" name="refundPolicy" value={v.refundPolicy} />
          <input type="hidden" name="goNoGoHoursBefore" value={v.goNoGoHoursBefore} />
        </>
      )}

      <Section title={t('create.basics')}>
        <TextField
          name="title"
          value={v.title}
          onChange={(x) => set('title', x)}
          maxLength={80}
          isRequired
          isInvalid={!!err('title')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('create.titleLabel')}</Label>
          <Input placeholder={t('create.titlePlaceholder')} className={`${box} min-h-12`} />
          <FieldError className={errorText}>{err('title')}</FieldError>
        </TextField>
        <TextField
          name="description"
          value={v.description}
          onChange={(x) => set('description', x)}
          maxLength={2000}
          isInvalid={!!err('description')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('create.descriptionLabel')}</Label>
          <TextArea rows={6} className={`${box} py-3`} />
          <Text slot="description" className={help}>
            {t('create.descriptionHelp')} ({v.description.length} / 2,000)
          </Text>
          <FieldError className={errorText}>{err('description')}</FieldError>
        </TextField>

        <PhotoUpload
          purpose="event_cover"
          value={v.cover}
          onChange={(x) => set('cover', x)}
          label={t('event.cover')}
          help={t('photo.coverHelp')}
        />
        {err('coverMediaId') && <p className={errorText}>{err('coverMediaId')}</p>}

        <div className="flex flex-col gap-4" data-invalid={tagError ? true : undefined}>
          <p className={label}>{t('create.tagsLabel')}</p>
          <p className={`${help} -mt-3`}>{t('create.tagsHelp')}</p>
          <TagFields tags={tags} selected={v.tagIds} onChange={(ids) => set('tagIds', ids)} />
          {tagError && (
            <p role="alert" className={errorText}>
              {tagError}
            </p>
          )}
        </div>
      </Section>

      <Section title={t('create.whenWhere')}>
        <ClientOnly fallback={<div className="h-20" />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField
              value={v.date}
              onChange={(d) => set('date', d)}
              isRequired
              isInvalid={!!err('startsAt')}
              className="flex flex-col gap-1.5"
            >
              <Label className={label}>{t('create.dateLabel')}</Label>
              <DateInput className={`${box} flex min-h-12 items-center gap-1`}>
                {(segment) => (
                  <DateSegment
                    segment={segment}
                    className="rounded-sm px-0.5 tabular-nums outline-none data-[focused]:bg-accent-surface data-[placeholder]:text-text-muted"
                  />
                )}
              </DateInput>
              <FieldError className={errorText}>{err('startsAt')}</FieldError>
            </DateField>
            <TimeField
              value={v.time}
              onChange={(x) => set('time', x)}
              isRequired
              className="flex flex-col gap-1.5"
            >
              <Label className={label}>{t('create.timeLabel')}</Label>
              <DateInput className={`${box} flex min-h-12 items-center gap-1`}>
                {(segment) => (
                  <DateSegment
                    segment={segment}
                    className="rounded-sm px-0.5 tabular-nums outline-none data-[focused]:bg-accent-surface data-[placeholder]:text-text-muted"
                  />
                )}
              </DateInput>
            </TimeField>
          </div>
        </ClientOnly>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="duration" className={label}>
            {t('create.durationLabel')}
          </label>
          <select
            id="duration"
            value={v.durationMinutes}
            onChange={(e) => set('durationMinutes', Number(e.target.value))}
            className={`${box} ${nativeFocus} min-h-12`}
          >
            {DURATIONS.map((m) => (
              <option key={m} value={m}>
                {durationLabel(m)}
              </option>
            ))}
          </select>
        </div>

        {mode === 'create' && (
          <RadioGroup
            value={v.repeat}
            onChange={(x) => set('repeat', x as EventFormValues['repeat'])}
            isInvalid={!!err('repeat')}
            className="flex flex-col gap-2"
          >
            <Label className={label}>{t('create.repeatLabel')}</Label>
            <div className="grid gap-2 sm:grid-cols-3">
              <Choice value="none" title={t('create.repeatNone')} />
              <Choice value="weekly" title={t('create.repeatWeekly')} />
              <Choice value="biweekly" title={t('create.repeatBiweekly')} />
            </div>
            {v.repeat !== 'none' && (
              <Text slot="description" className={help}>
                {t('create.repeatHelp')}
              </Text>
            )}
            <FieldError className={errorText}>{err('repeat')}</FieldError>
          </RadioGroup>
        )}

        <Switch
          isSelected={v.privateMode}
          onChange={(on) =>
            setV((prev) => ({ ...prev, privateMode: on, repeat: on ? 'none' : prev.repeat }))
          }
          className="group flex min-h-11 cursor-pointer items-center justify-between gap-4 text-base font-semibold text-text"
        >
          {t('create.privateToggle')}
          <span
            aria-hidden
            className="flex h-7 w-12 shrink-0 items-center rounded-pill bg-border-strong p-0.5 transition-colors group-data-[selected]:bg-accent group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-offset-2 group-data-[focus-visible]:outline-info"
          >
            <span className="size-6 rounded-pill bg-surface shadow-card transition-transform group-data-[selected]:translate-x-5" />
          </span>
        </Switch>
        {v.privateMode ? (
          <>
            <p className={help}>{t('create.privateHelp')}</p>
            <TextField
              value={v.privateAddress}
              onChange={(x) => set('privateAddress', x)}
              isInvalid={!!err('privateAddress')}
              maxLength={200}
              autoComplete="off"
              className="flex flex-col gap-1.5"
            >
              <Label className={label}>{t('create.privateAddress')}</Label>
              <Input
                placeholder={t('create.privateAddressPlaceholder')}
                className={`${box} min-h-12`}
              />
              <FieldError className={errorText}>{err('privateAddress')}</FieldError>
            </TextField>
            <VenuePicker
              value={v.area}
              onChange={(x) => set('area', x)}
              errorMessage={err('privateArea')}
              labelText={t('create.privateArea')}
              helpText={t('create.privateAreaHelp')}
            />
          </>
        ) : (
          <VenuePicker
            value={v.venue}
            onChange={(x) => set('venue', x)}
            errorMessage={err('venueId')}
          />
        )}
      </Section>

      <Section title={t('create.spots')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField
            value={v.minSpots}
            onChange={(n) => set('minSpots', Number.isNaN(n) ? 1 : n)}
            minValue={1}
            maxValue={500}
            isInvalid={!!err('minSpots')}
            className="flex flex-col gap-1.5"
          >
            <Label className={label}>{t('create.minLabel')}</Label>
            <Input className={`${box} min-h-12`} />
            <FieldError className={errorText}>{err('minSpots')}</FieldError>
          </NumberField>
          <NumberField
            value={v.maxSpots}
            onChange={(n) => set('maxSpots', Number.isNaN(n) ? 1 : n)}
            minValue={1}
            maxValue={500}
            isInvalid={!!err('maxSpots')}
            className="flex flex-col gap-1.5"
          >
            <Label className={label}>{t('create.maxLabel')}</Label>
            <Input className={`${box} min-h-12`} />
            <FieldError className={errorText}>{err('maxSpots')}</FieldError>
          </NumberField>
        </div>
        <p className={help}>{t('create.spotsHelp')}</p>
      </Section>

      {payments && (
        <PriceSection
          v={v}
          set={set}
          setup={payments}
          err={err}
          mode={mode}
          onPaid={() =>
            setV((prev) => ({
              ...prev,
              repeat: 'none',
              visibility: prev.visibility === 'approval' ? 'open' : prev.visibility,
            }))
          }
        />
      )}

      <Section title={t('create.whoCanJoin')}>
        <RadioGroup
          value={v.visibility}
          onChange={(x) => setVisibility(x as EventFormValues['visibility'])}
          aria-label={t('create.whoCanJoin')}
          isInvalid={!!err('visibility')}
          className="flex flex-col gap-2"
        >
          <Choice
            value="open"
            title={t('create.visibilityOpen')}
            body={t('create.visibilityOpenHelp')}
          />
          <Choice
            value="approval"
            title={t('create.visibilityApproval')}
            body={t('create.visibilityApprovalHelp')}
          />
          <Choice
            value="invite_link"
            title={t('create.visibilityInvite')}
            body={t('create.visibilityInviteHelp')}
          />
          <FieldError className={errorText}>{err('visibility')}</FieldError>
        </RadioGroup>
        <RadioGroup
          value={v.locationReveal}
          onChange={(x) => set('locationReveal', x as EventFormValues['locationReveal'])}
          className="flex flex-col gap-2"
        >
          <Label className={label}>{t('create.revealLabel')}</Label>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice value="public" title={t('create.revealPublic')} />
            <Choice value="after_approval" title={t('create.revealAfter')} />
          </div>
        </RadioGroup>
        <div className="flex flex-col gap-1">
          <Switch
            isSelected={v.guestsCanInvite}
            onChange={(on) => {
              setInviteTouched(true);
              set('guestsCanInvite', on);
            }}
            className="group flex min-h-11 cursor-pointer items-center justify-between gap-4 text-base font-semibold text-text"
          >
            {t('event.guestsCanInvite')}
            <span
              aria-hidden
              className="flex h-7 w-12 shrink-0 items-center rounded-pill bg-border-strong p-0.5 transition-colors group-data-[selected]:bg-accent group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-offset-2 group-data-[focus-visible]:outline-info"
            >
              <span className="size-6 rounded-pill bg-surface shadow-card transition-transform group-data-[selected]:translate-x-5" />
            </span>
          </Switch>
          <p className={help}>{t('event.guestsCanInviteHelp')}</p>
        </div>
        {communities.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="community" className={label}>
              {t('event.communityLabel')}
            </label>
            <select
              id="community"
              value={v.communityId}
              onChange={(e) => set('communityId', e.target.value)}
              aria-invalid={err('communityId') ? true : undefined}
              className={`${box} ${nativeFocus} min-h-12`}
            >
              <option value="">{t('event.noCommunity')}</option>
              {communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {err('communityId') && <p className={errorText}>{err('communityId')}</p>}
          </div>
        )}
      </Section>

      <ActionFormError state={state} />
      <div className="flex flex-wrap gap-3">
        {mode === 'create' ? (
          <>
            <Button type="submit" formAction={publish} size="lg" isDisabled={pending}>
              {t('create.publish')}
            </Button>
            <Button type="submit" formAction={save} tone="secondary" size="lg" isDisabled={pending}>
              {t('create.saveDraft')}
            </Button>
          </>
        ) : (
          <Button type="submit" formAction={save} size="lg" isDisabled={pending}>
            {t('create.saveChanges')}
          </Button>
        )}
      </div>
    </ActionForm>
  );
}
