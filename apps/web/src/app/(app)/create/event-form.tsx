'use client';

import {
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { unstable_rethrow } from 'next/navigation';
import {
  FieldError,
  Input,
  Label,
  NumberField,
  Radio,
  RadioGroup,
  Switch,
  TagGroup,
  TagList,
  Text,
  TextArea,
  TextField,
} from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import {
  EVENT_ARRIVAL_NOTE_MAX,
  EVENT_HOST_NOTE_MAX,
  EVENT_TAGS_MAX,
  formatWeekDate,
} from '@outpost/validation';
import { Paper } from '@/components/board';
import { Button } from '@/components/button';
import { ChoiceTag } from '@/components/choice-tag';
import { ActionForm, ActionFormError } from '@/components/action-form';
import { PhotoUpload, type PhotoValue } from '@/components/photo-upload';
import { VenuePicker, type PickedVenue } from '@/components/venue-picker';
import { wholeNumber } from '@/components/fields';
import { WeekStrip } from '@/components/week-strip';
import { money } from '@/lib/money';
import type { EventFormState } from './actions';
import {
  arrivalCheck,
  changedErrors,
  dayIs,
  goNoGoWhen,
  shownToAll,
  tooLong,
  usedLength,
  type HostWeek,
} from './plan-form';
import { centsFrom } from './price';

type TagDto = Schemas['TagDto'];

export interface EventFormValues {
  title: string;
  description: string;
  /** The host's three optional texts (ADR 0062). The day's steps are one per line. */
  hostNote: string;
  arrivalNote: string;
  dayPlan: string;
  tagIds: string[];
  /** YYYY-MM-DD in Calgary time, or empty. */
  date: string;
  /** HH:MM in Calgary time, or empty. */
  time: string;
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

type Action = (state: EventFormState, formData: FormData) => Promise<EventFormState>;

const DURATIONS = [30, 60, 90, 120, 180, 240, 360, 480];

const label = 'text-sm font-semibold text-text';
const help = 'text-sm text-text-muted';
const box =
  'w-full min-w-0 rounded-md border-[1.5px] border-border-strong bg-surface-raised px-4 text-base text-text outline-none data-[focused]:border-info data-[invalid]:border-danger';
/** For the browser's own fields, which never get React Aria's data-focused or data-invalid. */
const nativeFocus = 'focus:border-info aria-[invalid=true]:border-danger';
/**
 * The browser's own date and time fields: a phone opens its own picker. Without
 * appearance-none Safari on iOS gives them a width of its own and centres the value.
 */
const nativeDate =
  'block min-h-12 appearance-none [&::-webkit-date-and-time-value]:text-start [&::-webkit-date-and-time-value]:min-h-[1.5em]';
/** Two short fields side by side, one under the other when there is no room (320 px, large text). */
const pair = 'grid grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-x-4 gap-y-5';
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
    <fieldset className="flex min-w-0 flex-col gap-5">
      <legend className="float-left w-full">
        <h2 className="text-xl font-bold text-text">{title}</h2>
      </legend>
      {children}
    </fieldset>
  );
}

function Choice({ value, title, body }: { value: string; title: string; body?: string }) {
  return (
    <Radio
      value={value}
      className="group flex cursor-pointer gap-3 rounded-md border-[1.5px] border-border-strong bg-surface-raised p-3 data-[selected]:border-accent data-[selected]:bg-surface data-[selected]:ring-1 data-[selected]:ring-accent data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-info"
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

/** A hint from Outpost on the green panel, read out when it appears or changes. */
function Hint({ children, gap = 'empty:-mt-5' }: { children: ReactNode; gap?: string }) {
  return (
    // Always there, so a screen reader hears it fill; empty, it gives back the flex gap.
    <div role="status" className={gap}>
      {children && (
        <Paper tone="note" className="flex flex-col items-start gap-1 px-4 py-3 text-sm">
          {children}
        </Paper>
      )}
    </div>
  );
}

/** "The place changed": says so where the host changed it, with a way to the arrival note. */
function CheckArrival({
  message,
  field,
}: {
  message: string | null;
  field: RefObject<HTMLTextAreaElement | null>;
}) {
  return (
    <Hint>
      {message && (
        <>
          <p>{message}</p>
          <Button tone="quiet" className="px-0 text-sm" onPress={() => field.current?.focus()}>
            {t('createPlan.goToArrival')}
          </Button>
        </>
      )}
    </Hint>
  );
}

/**
 * 1. Which day? The host's own week first, any other date through the browser's date field,
 * which stays once it is open. The strip and the field always show the same date.
 */
function DaySection({
  v,
  set,
  week,
  err,
  children,
}: {
  v: EventFormValues;
  set: <K extends keyof EventFormValues>(k: K, value: EventFormValues[K]) => void;
  week: HostWeek;
  err: (k: string) => string | undefined;
  children: ReactNode;
}) {
  const id = useId();
  const dateField = useRef<HTMLInputElement>(null);
  const inWeek = week.days.some((d) => d.date === v.date);
  // One message covers the two fields: it goes with the empty one.
  const startError = err('startsAt');
  const timeError = !!startError && !!v.date && !v.time;
  const dateError = !!startError && !timeError;
  // Once shown the field stays, so it never goes away under someone typing in it.
  const [showDate, setShowDate] = useState(false);
  if (!showDate && ((v.date && !inWeek) || dateError)) setShowDate(true);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (asked) dateField.current?.focus();
  }, [asked]);

  const is = dayIs(week, v.date);
  const day = v.date && inWeek ? formatWeekDate(v.date, { weekday: 'long' }) : '';
  const durations = DURATIONS.includes(v.durationMinutes)
    ? DURATIONS
    : [...DURATIONS, v.durationMinutes].sort((a, b) => a - b);

  return (
    <Section title={t('createPlan.stepDay')}>
      <div className="flex flex-col gap-3">
        <WeekStrip days={week.days} selected={v.date} onPick={(date) => set('date', date)} />
        {!showDate && (
          <Button
            tone="quiet"
            className="self-end px-0 text-sm"
            onPress={() => {
              setShowDate(true);
              setAsked(true);
            }}
          >
            {t('createPlan.laterDate')}
          </Button>
        )}
        <Hint gap="empty:-mt-3">
          {is === 'clear'
            ? t('createPlan.dayClear', { day })
            : is
              ? t('createPlan.dayBusy', { day, count: is })
              : null}
        </Hint>
      </div>
      {showDate && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-date`} className={label}>
            {t('create.dateLabel')}
          </label>
          <input
            ref={dateField}
            id={`${id}-date`}
            type="date"
            required
            min={week.days[0]?.date}
            value={v.date}
            onChange={(e) => set('date', e.target.value)}
            aria-invalid={dateError || undefined}
            aria-describedby={dateError ? `${id}-start-error` : undefined}
            className={`${box} ${nativeFocus} ${nativeDate}`}
          />
        </div>
      )}
      <div className={pair}>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-time`} className={label}>
            {t('create.timeLabel')}
          </label>
          <input
            id={`${id}-time`}
            type="time"
            required
            value={v.time}
            onChange={(e) => set('time', e.target.value)}
            aria-invalid={timeError || undefined}
            aria-describedby={timeError ? `${id}-start-error` : undefined}
            className={`${box} ${nativeFocus} ${nativeDate}`}
          />
        </div>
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
            {durations.map((m) => (
              <option key={m} value={m}>
                {durationLabel(m)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {startError && (
        <p id={`${id}-start-error`} className={errorText}>
          {startError}
        </p>
      )}
      {children}
    </Section>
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
          <ChoiceTag key={tg.id} id={tg.id} label={tg.label} />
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

/** Screen 5.4, part of "Spots and money": price per person, the all-in preview, refund policy and payouts. */
function PriceFields({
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
  const decided = goNoGoWhen(v.date, v.time, v.goNoGoHoursBefore);
  return (
    <>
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
          <Paper tone="note" className="px-4 py-3">
            <p className="font-semibold" aria-live="polite">
              {t('pay.pricePreview', { allIn: money(cents + fee), price: money(cents) })}
            </p>
          </Paper>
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
            formatOptions={wholeNumber}
            minValue={2}
            maxValue={336}
            isDisabled={setup.locked}
            isInvalid={!!err('goNoGoHoursBefore')}
            className="flex flex-col gap-1.5"
          >
            <Label className={label}>{t('pay.goNoGoLabel')}</Label>
            <Input className={`${box} min-h-12 max-w-32`} />
            <Text slot="description" className={help}>
              {decided && (
                <strong className="font-bold text-text">
                  {t('createPlan.goNoGoDate', { when: decided })}{' '}
                </strong>
              )}
              {t('pay.goNoGoHelp')}
            </Text>
            <FieldError className={errorText}>{err('goNoGoHoursBefore')}</FieldError>
          </NumberField>
          <p className={help}>{t('pay.paidLimits')}</p>
          {setup.payoutsReady && <p className={help}>{t('pay.payoutsActive')}</p>}
          {!setup.payoutsReady && mode === 'create' && (
            <Paper as="p" tone="note" className="px-4 py-3 text-sm">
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
            </Paper>
          )}
          {!setup.locked && <p className={help}>{t('pay.lockedAfterPublish')}</p>}
        </>
      )}
    </>
  );
}

/**
 * Text is never lost to a dropped connection: when the action itself can't be reached, the
 * form says so and stays, instead of giving way to the error page. A redirect goes through.
 */
const keepingText =
  (action: Action, values: EventFormValues) =>
  async (state: Answer, formData: FormData): Promise<Answer> => {
    try {
      return { ...(await action(state, formData)), values };
    } catch (e) {
      unstable_rethrow(e);
      return { error: 'errors.generic', values };
    }
  };

/** What the server answered, with the values it was asked about. */
type Answer = EventFormState & { values?: EventFormValues };

export function EventForm({
  tags,
  communities,
  initial,
  action,
  publishAction,
  mode,
  initialError,
  payments,
  week,
  hostName,
}: {
  tags: TagDto[];
  communities: HostedCommunity[];
  initial: EventFormValues;
  /** Create: save a draft. Edit: save changes. */
  action: Action;
  /** Create only: save and publish. */
  publishAction?: Action;
  mode: 'create' | 'edit';
  initialError?: string;
  payments?: PaymentsSetup;
  /** The host's own seven days. */
  week: HostWeek;
  /** Signs the note, as it will on the plan. */
  hostName: string;
}) {
  const [v, setV] = useState(initial);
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
  const [saveState, save, saving] = useActionState(keepingText(action, v), {} as Answer);
  const [publishState, publish, publishing] = useActionState(
    keepingText(publishAction ?? (async (s) => s), v),
    {} as Answer,
  );
  const state = publishState.error || publishState.fieldErrors ? publishState : saveState;
  // A field's error goes as soon as the host changes that field, and stays gone until the next
  // submit. Focus and the alert follow `state`, which this leaves alone, so nothing moves or is
  // read out again.
  const [settled, setSettled] = useState<{ state: Answer; keys: string[] }>({ state, keys: [] });
  const changed = state.values ? changedErrors(state.fieldErrors, state.values, v) : [];
  const before = settled.state === state ? settled.keys : [];
  if (settled.state !== state || changed.some((k) => !before.includes(k))) {
    setSettled({ state, keys: [...new Set([...before, ...changed])] });
  }
  const err = (k: string) => {
    const key = settled.keys.includes(k) ? undefined : state.fieldErrors?.[k];
    return key ? tDynamic(key) : undefined;
  };
  const errorsLeft =
    !!state.error || Object.keys(state.fieldErrors ?? {}).some((k) => !settled.keys.includes(k));
  const pending = saving || publishing;
  const cents = centsFrom(v.price);

  const arrivalField = useRef<HTMLTextAreaElement>(null);
  const check =
    mode === 'edit' ? arrivalCheck(initial, v, v.arrivalNote) : { moved: false, opened: false };
  const errOf = (k: 'hostNote' | 'arrivalNote' | 'dayPlan') => {
    const long = tooLong(k, v[k]);
    return long ? tDynamic(long) : err(k);
  };
  const keepAddressOut = v.privateMode && (
    <span className="mt-1 block font-semibold text-text">{t('createPlan.keepAddressOut')}</span>
  );

  const tagError =
    err('tagIds') ?? (v.tagIds.length > EVENT_TAGS_MAX ? t('errors.event.tooManyTags') : undefined);

  return (
    <ActionForm state={state} validationBehavior="aria" className="flex flex-col gap-10">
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
      <input type="hidden" name="date" value={v.date} />
      <input type="hidden" name="time" value={v.time} />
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

      <DaySection v={v} set={set} week={week} err={err}>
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
      </DaySection>

      <Section title={t('createPlan.stepWhat')}>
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
        <CheckArrival
          message={check.moved ? t('createPlan.arrivalMoved') : null}
          field={arrivalField}
        />

        <PhotoUpload
          purpose="event_cover"
          value={v.cover}
          onChange={(x) => set('cover', x)}
          shape="thumb"
          label={t('event.cover')}
          help={t('photo.coverHelp')}
        />
        {err('coverMediaId') && <p className={errorText}>{err('coverMediaId')}</p>}

        <TextField
          name="hostNote"
          value={v.hostNote}
          // One line on the plan, so a line break is a space here too.
          onChange={(x) => set('hostNote', x.replace(/\s*\n\s*/g, ' '))}
          isInvalid={!!errOf('hostNote')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('createPlan.note')}</Label>
          {/* Drawn as the plan will show it (components/board.tsx, Note). */}
          <div className="my-1.5 max-w-sm rotate-(--rotate-note) bg-note px-3.5 pt-2.5 pb-3 text-on-note shadow-note forced-colors:border">
            <TextArea
              rows={2}
              dir="auto"
              className="block field-sizing-content min-h-[2lh] w-full resize-none border-b-[1.5px] border-on-note-muted bg-transparent text-base leading-snug text-on-note outline-none"
            />
            <p dir="auto" className="mt-1 text-caption font-bold text-on-note-muted">
              {hostName}
            </p>
          </div>
          <Text slot="description" className={help}>
            {t('createPlan.noteHelp')}{' '}
            {t('createPlan.count', { used: usedLength(v.hostNote), max: EVENT_HOST_NOTE_MAX })}
            {keepAddressOut}
          </Text>
          <FieldError className={errorText}>{errOf('hostNote')}</FieldError>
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

      <Section title={t('createPlan.stepHow')}>
        <TextField
          name="arrivalNote"
          value={v.arrivalNote}
          onChange={(x) => set('arrivalNote', x)}
          isInvalid={!!errOf('arrivalNote')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('createPlan.arrival')}</Label>
          <TextArea ref={arrivalField} rows={3} dir="auto" className={`${box} py-3`} />
          <Text slot="description" className={help}>
            {t('createPlan.arrivalHelp')}{' '}
            {shownToAll(v) ? t('createPlan.arrivalForAll') : t('createPlan.arrivalForGoing')}{' '}
            {t('createPlan.count', {
              used: usedLength(v.arrivalNote),
              max: EVENT_ARRIVAL_NOTE_MAX,
            })}
          </Text>
          <FieldError className={errorText}>{errOf('arrivalNote')}</FieldError>
        </TextField>
        <TextField
          name="dayPlan"
          value={v.dayPlan}
          onChange={(x) => set('dayPlan', x)}
          isInvalid={!!errOf('dayPlan')}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('createPlan.dayPlan')}</Label>
          <TextArea rows={6} dir="auto" className={`${box} py-3`} />
          <Text slot="description" className={help}>
            {t('createPlan.dayPlanHelp')}
            {keepAddressOut}
          </Text>
          <FieldError className={errorText}>{errOf('dayPlan')}</FieldError>
        </TextField>
      </Section>

      <Section title={payments ? t('createPlan.stepSpots') : t('createPlan.stepSpotsFree')}>
        <div className={pair}>
          <NumberField
            value={v.minSpots}
            onChange={(n) => set('minSpots', Number.isNaN(n) ? 1 : n)}
            formatOptions={wholeNumber}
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
            formatOptions={wholeNumber}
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
        {/* Nothing while the price can't be read: it is neither free nor a price yet. */}
        {!Number.isNaN(cents) && (
          <p className={help}>
            {cents > 0 ? t('createPlan.spotsHelpPaid') : t('create.spotsHelp')}
          </p>
        )}
        {payments && (
          <PriceFields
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
      </Section>

      <Section title={t('createPlan.stepWho')}>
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
        {/* A private address is only ever for the people who are in, so there is no choice to make. */}
        {!v.privateMode && (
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
        )}
        <CheckArrival
          message={check.opened ? t('createPlan.arrivalOpened') : null}
          field={arrivalField}
        />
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

      {errorsLeft && <ActionFormError state={state} />}
      <div className="flex flex-wrap gap-3">
        {mode === 'create' ? (
          <>
            <Button type="submit" formAction={save} tone="secondary" size="lg" isDisabled={pending}>
              {t('create.saveDraft')}
            </Button>
            <Button
              type="submit"
              formAction={publish}
              size="lg"
              className="flex-1 sm:flex-none sm:px-12"
              isDisabled={pending}
            >
              {t('create.publish')}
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
