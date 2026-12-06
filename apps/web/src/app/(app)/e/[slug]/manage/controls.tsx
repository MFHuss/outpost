'use client';

import { useActionState, useState, useTransition } from 'react';
import { Form, Label, TextArea, TextField } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FormError } from '@/components/fields';
import {
  cancelEvent,
  decideRequest,
  publishEvent,
  rotateInviteLink,
  setSeriesPaused,
  updateSeries,
  type ActionState,
} from '../../actions';

export function RequestActions(ids: { eventId: string; slug: string; participationId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const decide = (approve: boolean) =>
    start(async () => {
      const res = await decideRequest(ids, approve);
      setError(res.error);
    });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Button isDisabled={pending} onPress={() => decide(true)}>
          {t('manage.approve')}
        </Button>
        <Button tone="secondary" isDisabled={pending} onPress={() => decide(false)}>
          {t('manage.decline')}
        </Button>
      </div>
      {error && <p className="text-sm font-medium text-danger">{tDynamic(error)}</p>}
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
      <code className="block overflow-x-auto rounded-md bg-surface-muted px-3 py-2 text-sm text-text">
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

/** Screen 5.12: change the time of every upcoming date at once. */
export function SeriesEdit({
  seriesId,
  slug,
  startTime,
  durationMinutes,
}: {
  seriesId: string;
  slug: string;
  /** HH:MM, local to the event. */
  startTime: string;
  durationMinutes: number;
}) {
  const [state, action, pending] = useActionState(
    updateSeries.bind(null, { seriesId, slug }),
    {} as ActionState,
  );
  const durations = DURATIONS.includes(durationMinutes)
    ? DURATIONS
    : [...DURATIONS, durationMinutes].sort((a, b) => a - b);
  const box =
    'min-h-12 w-full rounded-md border-2 border-border bg-surface px-4 text-base text-text outline-none focus:border-info';
  return (
    <Form action={action} className="flex flex-col gap-4 rounded-lg bg-surface p-5 shadow-card">
      <p className="text-lg font-bold text-text">{t('manage.seriesEdit')}</p>
      <p className="text-sm text-text-muted">{t('manage.seriesEditHelp')}</p>
      <FormError message={state.error && tDynamic(state.error)} />
      {state.done && (
        <p role="status" className="text-sm font-semibold text-success">
          {t('manage.seriesSaved')}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="series-time" className="text-sm font-semibold text-text">
            {t('manage.seriesTimeLabel')}
          </label>
          <input
            id="series-time"
            name="startTime"
            type="time"
            required
            defaultValue={startTime}
            className={box}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="series-duration" className="text-sm font-semibold text-text">
            {t('create.durationLabel')}
          </label>
          <select
            id="series-duration"
            name="durationMinutes"
            defaultValue={durationMinutes}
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
      <Button type="submit" tone="secondary" isDisabled={pending} className="self-start">
        {t('manage.seriesSave')}
      </Button>
    </Form>
  );
}

/** Screen 5.11 for free events: says who will be told before anything happens. */
export function CancelEvent({
  eventId,
  slug,
  title,
  going,
  isDraft,
}: {
  eventId: string;
  slug: string;
  title: string;
  going: number;
  isDraft: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    cancelEvent.bind(null, { eventId, slug, isDraft }),
    {} as ActionState,
  );
  if (!open) {
    return (
      <Button tone="quiet" className="self-start px-0 text-danger" onPress={() => setOpen(true)}>
        {isDraft ? t('manage.deleteDraft') : t('manage.cancelEvent')}
      </Button>
    );
  }
  return (
    <Form
      action={action}
      className="flex flex-col gap-4 rounded-lg border-2 border-danger-surface bg-surface p-5"
    >
      <p className="text-lg font-bold text-text">{t('manage.cancelTitle', { title })}</p>
      {!isDraft && going > 0 && (
        <p className="text-text-muted">{t('manage.cancelBody', { count: going })}</p>
      )}
      <FormError message={state.error && tDynamic(state.error)} />
      {!isDraft && (
        <TextField name="reason" maxLength={500} className="flex flex-col gap-1.5">
          <Label className="text-sm font-semibold text-text">{t('manage.cancelReasonLabel')}</Label>
          <TextArea
            rows={3}
            className="w-full rounded-md border-2 border-border bg-surface px-4 py-3 text-base text-text outline-none data-[focused]:border-info"
          />
        </TextField>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" isDisabled={pending} className="bg-danger data-[hovered]:bg-danger">
          {isDraft ? t('manage.deleteDraft') : t('manage.cancelConfirm')}
        </Button>
        <Button tone="secondary" onPress={() => setOpen(false)}>
          {t('manage.cancelKeep')}
        </Button>
      </div>
    </Form>
  );
}
