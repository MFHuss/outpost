'use client';

import { useActionState, useRef, useState, useTransition } from 'react';
import {
  FieldError,
  Input,
  Label,
  NumberField,
  Text,
  TextArea,
  TextField,
} from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import {
  EVENT_DESCRIPTION_MAX,
  EVENT_SPOTS_MAX,
  EVENT_TAGS_MAX,
  EVENT_TITLE_MAX,
  CHAT_LINK_MAX,
} from '@outpost/validation';
import { ActionButton } from '@/components/action-button';
import { ActionForm, ActionFormError } from '@/components/action-form';
import { paperStyles } from '@/components/surfaces';
import { Button } from '@/components/button';
import { fieldBox } from '@/components/field-styles';
import { FormError, wholeNumber } from '@/components/fields';
import { useSwapFocus } from '@/components/swap-focus';
import { VenuePicker, type PickedVenue } from '@/components/venue-picker';
import { money } from '@/lib/money';
import { cancelImpactLine } from '@/lib/paid-state';
import { getCancelImpact } from '../../../pay-actions';
import { TagFields } from '../../../create/event-form';
import type { SeriesInitial } from '../../series-form';
import {
  cancelEvent,
  decideRequest,
  publishEvent,
  rotateInviteLink,
  setChatLink,
  setSeriesPaused,
  updateSeries,
  type ActionState,
} from '../../actions';

/** Decline asks first, as on the phone: the person can't ask again. */
export function RequestActions({
  name,
  ...ids
}: {
  eventId: string;
  slug: string;
  participationId: string;
  name: string;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-2">
        <Button
          isDisabled={pending}
          onPress={() => start(async () => setError((await decideRequest(ids, true)).error))}
        >
          {t('manage.approve')}
        </Button>
        <ActionButton
          action={decideRequest}
          args={[ids, false]}
          tone="secondary"
          aria-label={t('manage.declineNamed', { name })}
          confirm={t('manage.declineConfirm', { name })}
          confirmLabel={t('manage.decline')}
          cancelLabel={t('common.cancel')}
        >
          {t('manage.decline')}
        </ActionButton>
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {tDynamic(error)}
        </p>
      )}
    </div>
  );
}

export function PublishButton(ids: { eventId: string; slug: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <div className="flex flex-col gap-2">
      <FormError message={error && tDynamic(error)} />
      <Button
        size="lg"
        isDisabled={pending}
        onPress={() =>
          start(async () => {
            const res = await publishEvent(ids);
            setError(res?.error);
          })
        }
      >
        {t('create.publish')}
      </Button>
    </div>
  );
}

export function InviteLink({ eventId, slug, url }: { eventId: string; slug: string; url: string }) {
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <code className="block wrap-anywhere rounded-md bg-surface-muted px-3 py-2 text-sm text-text">
        {url}
      </code>
      <div className="flex flex-wrap gap-2">
        <Button
          tone="secondary"
          onPress={async () => {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          }}
        >
          <span aria-live="polite">{copied ? t('event.copied') : t('event.copyLink')}</span>
        </Button>
        <Button
          tone="quiet"
          isDisabled={pending}
          onPress={() => start(() => rotateInviteLink({ eventId, slug }))}
        >
          {t('manage.newLink')}
        </Button>
      </div>
    </div>
  );
}

/** ADR 0047: the host's after-event group chat link, before or after the event. */
export function ChatLinkForm({
  eventId,
  slug,
  current,
  setBy,
}: {
  eventId: string;
  slug: string;
  current: string | null;
  /** Who set the stored link (hosts and co-hosts see it); null when none is recorded. */
  setBy: { displayName: string } | null;
}) {
  const [state, action, pending] = useActionState(setChatLink.bind(null, { eventId, slug }), {});
  const [value, setValue] = useState(current ?? '');
  // Who set the link: the page's value, replaced by the server's answer after a save, and by
  // the page's again whenever a refresh brings a different one.
  const propSetter = current ? (setBy?.displayName ?? null) : null;
  const [setter, setSetter] = useState(propSetter);
  const [seenProp, setSeenProp] = useState(propSetter);
  if (seenProp !== propSetter) {
    setSeenProp(propSetter);
    setSetter(propSetter);
  }
  // After a save, the field shows the link the server stored, not what was typed.
  const [seenState, setSeenState] = useState(state);
  if (seenState !== state) {
    setSeenState(state);
    if (state.done && state.chatLink !== undefined) {
      setValue(state.chatLink ?? '');
      setSetter(state.chatLink ? (state.chatLinkSetBy?.displayName ?? null) : null);
    }
  }
  return (
    <ActionForm action={action} state={state} className="flex flex-col gap-3">
      <TextField
        name="chatLink"
        type="url"
        value={value}
        onChange={setValue}
        maxLength={CHAT_LINK_MAX}
        isInvalid={!!state.error}
        className="flex flex-col gap-1.5"
      >
        <Label className="text-sm font-semibold text-text">{t('chatLink.hostLabel')}</Label>
        <Input placeholder="https://chat.whatsapp.com/…" className={fieldBox} />
        <Text slot="description" className="flex flex-col gap-1 text-sm text-text-muted">
          {setter && (
            <span className="font-semibold text-text">{t('chatLink.setBy', { name: setter })}</span>
          )}
          <span>{t('chatLink.hostWho')}</span>
          <span className="font-semibold text-text">{t('chatLink.hostPhones')}</span>
          <span>{t('chatLink.hostHelp')}</span>
          <span>{t('chatLink.hostForwarded')}</span>
        </Text>
        <FieldError className="text-sm font-medium text-danger">
          {state.error ? tDynamic(state.error) : null}
        </FieldError>
      </TextField>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" name="intent" value="save" tone="secondary" isDisabled={pending}>
          {t('chatLink.save')}
        </Button>
        {current && (
          <Button
            type="submit"
            name="intent"
            value="remove"
            tone="quiet"
            isDisabled={pending}
            onPress={() => setValue('')}
          >
            {t('chatLink.remove')}
          </Button>
        )}
        {state.done && !pending && (
          <span role="status" className="text-sm font-semibold text-success">
            {t('chatLink.saved')}
          </span>
        )}
      </div>
    </ActionForm>
  );
}

export function SeriesToggle({
  seriesId,
  slug,
  paused,
}: {
  seriesId: string;
  slug: string;
  paused: boolean;
}) {
  const [pending, start] = useTransition();
  return (
    <Button
      tone="secondary"
      isDisabled={pending}
      onPress={() => start(() => setSeriesPaused({ seriesId, slug }, !paused))}
    >
      {paused ? t('manage.resumeSeries') : t('manage.pauseSeries')}
    </Button>
  );
}

const DURATIONS = [30, 60, 90, 120, 180, 240, 360, 480];

/** Screen 5.12: change every upcoming date of a series at once. */
export function SeriesEdit({
  seriesId,
  slug,
  initial,
  venue,
  tags,
}: {
  seriesId: string;
  slug: string;
  initial: SeriesInitial;
  venue: PickedVenue | null;
  tags: Schemas['TagDto'][];
}) {
  const [state, action, pending] = useActionState(
    updateSeries.bind(null, { seriesId, slug, initial }),
    {} as ActionState,
  );
  const [pickedVenue, setPickedVenue] = useState<PickedVenue | null>(venue);
  const [tagIds, setTagIds] = useState(initial.tagIds);
  const [minSpots, setMinSpots] = useState(initial.minSpots);
  const [maxSpots, setMaxSpots] = useState(initial.maxSpots);
  const durations = DURATIONS.includes(initial.durationMinutes)
    ? DURATIONS
    : [...DURATIONS, initial.durationMinutes].sort((a, b) => a - b);
  const label = 'text-sm font-semibold text-text';
  const box = fieldBox;
  return (
    <ActionForm
      action={action}
      state={state}
      className={paperStyles('paper', 'flex flex-col gap-4 p-5')}
    >
      <p className="text-lg font-bold text-text">{t('manage.seriesEdit')}</p>
      <p className="text-sm text-text-muted">{t('manage.seriesEditHelp')}</p>
      {state.done && (
        <p role="status" className="text-sm font-semibold text-success">
          {t('manage.seriesSaved')}
          {state.keptTime?.length
            ? ` ${t('manage.seriesTimeKept', {
                count: state.keptTime.length,
                dates: new Intl.ListFormat('en-CA', { type: 'conjunction' }).format(state.keptTime),
              })}`
            : null}
          {state.keptNote?.length
            ? ` ${t('createPlan.seriesNoteKept', {
                count: state.keptNote.length,
                dates: new Intl.ListFormat('en-CA', { type: 'conjunction' }).format(state.keptNote),
              })}`
            : null}
        </p>
      )}
      <input type="hidden" name="venueId" value={pickedVenue?.id ?? ''} />
      <input type="hidden" name="minSpots" value={minSpots} />
      <input type="hidden" name="maxSpots" value={maxSpots} />
      {tagIds.map((id) => (
        <input key={id} type="hidden" name="tagIds" value={id} />
      ))}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="series-title" className={label}>
          {t('create.titleLabel')}
        </label>
        <input
          id="series-title"
          name="title"
          type="text"
          required
          minLength={3}
          maxLength={EVENT_TITLE_MAX}
          defaultValue={initial.title}
          className={box}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="series-description" className={label}>
          {t('create.descriptionLabel')}
        </label>
        <textarea
          id="series-description"
          name="description"
          rows={5}
          maxLength={EVENT_DESCRIPTION_MAX}
          defaultValue={initial.description}
          className={`${box} py-3`}
        />
      </div>
      {(
        [
          ['hostNote', 2, t('createPlan.note'), t('createPlan.noteHelp')],
          ['arrivalNote', 3, t('createPlan.arrival'), t('createPlan.arrivalHelp')],
          ['dayPlan', 6, t('createPlan.dayPlan'), t('createPlan.dayPlanHelp')],
        ] as const
      ).map(([name, rows, title, help]) => (
        <div key={name} className="flex flex-col gap-1.5">
          <label htmlFor={`series-${name}`} className={label}>
            {title}
          </label>
          <textarea
            id={`series-${name}`}
            name={name}
            rows={rows}
            dir="auto"
            defaultValue={initial[name]}
            aria-describedby={`series-${name}-help`}
            className={`${box} py-3`}
          />
          <p id={`series-${name}-help`} className="text-sm text-text-muted">
            {help}
          </p>
        </div>
      ))}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="series-time" className={label}>
            {t('manage.seriesTimeLabel')}
          </label>
          <input
            id="series-time"
            name="startTime"
            type="time"
            required
            defaultValue={initial.startTime}
            className={box}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="series-duration" className={label}>
            {t('create.durationLabel')}
          </label>
          <select
            id="series-duration"
            name="durationMinutes"
            defaultValue={initial.durationMinutes}
            className={box}
          >
            {durations.map((m) => (
              <option key={m} value={m}>
                {m < 60 || m % 60
                  ? t('create.durationMinutes', { count: m })
                  : t('create.duration', { count: m / 60 })}
              </option>
            ))}
          </select>
        </div>
      </div>
      <VenuePicker value={pickedVenue} onChange={setPickedVenue} />
      <div role="status">
        {initial.arrivalNote && pickedVenue && pickedVenue.id !== initial.venueId && (
          <p className="rounded-lg bg-accent-surface px-4 py-3 text-sm text-text">
            {t('createPlan.seriesNoteMoved')}
          </p>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <NumberField
          value={minSpots}
          onChange={(n) => setMinSpots(Number.isNaN(n) ? 1 : n)}
          formatOptions={wholeNumber}
          minValue={1}
          maxValue={EVENT_SPOTS_MAX}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('create.minLabel')}</Label>
          <Input className={box} />
        </NumberField>
        <NumberField
          value={maxSpots}
          onChange={(n) => setMaxSpots(Number.isNaN(n) ? 1 : n)}
          formatOptions={wholeNumber}
          minValue={1}
          maxValue={EVENT_SPOTS_MAX}
          className="flex flex-col gap-1.5"
        >
          <Label className={label}>{t('create.maxLabel')}</Label>
          <Input className={box} />
        </NumberField>
      </div>
      <div className="flex flex-col gap-4">
        <p className={label}>{t('create.tagsLabel')}</p>
        <p className="-mt-3 text-sm text-text-muted">{t('create.tagsHelp')}</p>
        <TagFields tags={tags} selected={tagIds} onChange={setTagIds} />
        {tagIds.length > EVENT_TAGS_MAX && (
          <p role="alert" className="text-sm font-medium text-danger">
            {t('errors.event.tooManyTags')}
          </p>
        )}
      </div>
      <ActionFormError state={state} />
      <Button type="submit" tone="secondary" isDisabled={pending} className="self-start">
        {t('manage.seriesSave')}
      </Button>
    </ActionForm>
  );
}

type Impact = Schemas['CancelImpactDto'];

/**
 * Screen 5.11: says who will be told, and for paid events what happens to the money. For the
 * event's own host on a live paid event (`paidImpact`) the refunds are read each time the sheet
 * opens, Confirm waits for them, and the cancel carries them so the API refuses it if they have
 * changed since (409 `cancel_changed`); the sheet then shows the new figures.
 */
export function CancelEvent({
  eventId,
  slug,
  title,
  going,
  isDraft,
  paidImpact = false,
  eventStatus,
}: {
  eventId: string;
  slug: string;
  title: string;
  going: number;
  isDraft: boolean;
  paidImpact?: boolean;
  /** The event's status: on a confirmed event charges can still be on their way. */
  eventStatus?: string;
}) {
  const [open, setOpen] = useState(false);
  const [impact, setImpact] = useState<
    { state: 'loading' } | { state: 'failed' } | { state: 'ready'; data: Impact }
  >({ state: 'loading' });
  // Each open or retry gets a number; an answer to an earlier one is ignored.
  const asked = useRef(0);
  const [state, action, pending] = useActionState(
    cancelEvent.bind(null, { eventId, slug, isDraft }),
    {} as ActionState,
  );
  // A refused cancel brings the refunds as they are now: they replace the ones on screen.
  const [seenState, setSeenState] = useState(state);
  if (seenState !== state) {
    setSeenState(state);
    if (state.cancelImpact) setImpact({ state: 'ready', data: state.cancelImpact });
  }
  const { trigger, panel } = useSwapFocus<HTMLParagraphElement>(open);

  function load() {
    const n = ++asked.current;
    setImpact({ state: 'loading' });
    const settle = (next: typeof impact) => {
      if (n === asked.current) setImpact(next);
    };
    getCancelImpact(eventId).then(
      (res) => settle('impact' in res ? { state: 'ready', data: res.impact } : { state: 'failed' }),
      () => settle({ state: 'failed' }),
    );
  }

  if (!open) {
    return (
      <Button
        ref={trigger}
        tone="quiet"
        className="self-start px-0 text-danger"
        onPress={() => {
          setOpen(true);
          if (paidImpact) load();
        }}
      >
        {isDraft ? t('manage.deleteDraft') : t('manage.cancelEvent')}
      </Button>
    );
  }
  const shown = paidImpact && impact.state === 'ready' ? impact.data : null;
  const line = shown && cancelImpactLine(shown, eventStatus ?? 'confirmed');
  return (
    <ActionForm
      action={action}
      state={state}
      aria-labelledby="cancel-event-title"
      className="flex flex-col gap-4 rounded-lg border-[1.5px] border-danger bg-surface p-5"
    >
      <p ref={panel} id="cancel-event-title" tabIndex={-1} className="text-lg font-bold text-text">
        {t('manage.cancelTitle', { title })}
      </p>
      {!isDraft && going > 0 && (
        <p className="text-text-muted">{t('manage.cancelBody', { count: going })}</p>
      )}
      {paidImpact && impact.state === 'loading' && (
        <p role="status" className="text-sm text-text-muted">
          {t('common.loading')}
        </p>
      )}
      {paidImpact && impact.state === 'failed' && (
        <>
          <FormError message={t('errors.generic')} />
          <Button tone="secondary" className="self-start" onPress={load}>
            {t('common.retry')}
          </Button>
        </>
      )}
      {line && (
        <p className="font-semibold text-text">
          {line.key === 'pay.cancelImpact'
            ? t(line.key, {
                count: line.refunded,
                refunded: line.refunded,
                amount: money(line.refundCents),
              })
            : t(line.key)}
        </p>
      )}
      {shown && (
        <>
          <input type="hidden" name="expectedRefunded" value={shown.refunded} />
          <input type="hidden" name="expectedRefundCents" value={shown.refundCents} />
        </>
      )}
      {!isDraft && (
        <TextField name="reason" maxLength={500} className="flex flex-col gap-1.5">
          <Label className="text-sm font-semibold text-text">{t('manage.cancelReasonLabel')}</Label>
          <TextArea rows={3} className={`${fieldBox} py-3`} />
        </TextField>
      )}
      <ActionFormError state={state} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          isDisabled={pending || (paidImpact && !shown)}
          className="bg-danger data-[hovered]:bg-danger"
        >
          {isDraft ? t('manage.deleteDraft') : t('manage.cancelConfirm')}
        </Button>
        <Button tone="secondary" onPress={() => setOpen(false)}>
          {t('manage.cancelKeep')}
        </Button>
      </div>
    </ActionForm>
  );
}
