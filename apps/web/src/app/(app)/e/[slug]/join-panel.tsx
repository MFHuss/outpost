'use client';

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
  type TransitionStartFunction,
} from 'react';
import { TextArea, TextField, Label, FieldError } from 'react-aria-components';
import { CalendarPlus, CheckCircle } from '@phosphor-icons/react';
import { t, tDynamic } from '@outpost/i18n';
import { ActionForm } from '@/components/action-form';
import { Button } from '@/components/button';
import { buttonStyles } from '@/components/button-styles';
import { FormError } from '@/components/fields';
import { useTearOff } from '@/components/spots-bar';
import { useSwapFocus } from '@/components/swap-focus';
import { joinEvent, leaveEvent, type ActionState } from '../actions';

export interface JoinPanelProps {
  eventId: string;
  slug: string;
  invite?: string;
  mode: 'open' | 'approval';
  status: 'none' | 'going' | 'requested' | 'declined';
  full: boolean;
  calendarHref: string;
}

function LeaveButton({
  eventId,
  slug,
  label,
  pending,
  start,
}: {
  eventId: string;
  slug: string;
  label: string;
  /** The panel's transition, so it knows when the leave it moves focus for is done. */
  pending: boolean;
  start: TransitionStartFunction;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string>();
  const { trigger, panel } = useSwapFocus(confirming);
  if (!confirming) {
    return (
      <Button
        ref={trigger}
        tone="quiet"
        className="self-start px-0"
        onPress={() => setConfirming(true)}
      >
        {label}
      </Button>
    );
  }
  return (
    <div
      ref={panel}
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-md bg-surface-muted p-4"
      role="group"
      aria-label={label}
    >
      <p className="text-sm text-text">{t('event.leaveConfirm')}</p>
      <FormError message={error && tDynamic(error)} />
      <div className="flex flex-wrap gap-2">
        <Button
          tone="secondary"
          isDisabled={pending}
          onPress={() =>
            start(async () => {
              const res = await leaveEvent({ eventId, slug });
              if (res.error) setError(res.error);
            })
          }
        >
          {t('event.leaveYes')}
        </Button>
        <Button tone="quiet" onPress={() => setConfirming(false)}>
          {t('event.keep')}
        </Button>
      </div>
    </div>
  );
}

/** The one primary action on the event page, in whatever state the person is in. */
export function JoinPanel(props: JoinPanelProps) {
  const [state, action, pending] = useActionState(
    joinEvent.bind(null, { eventId: props.eventId, slug: props.slug, invite: props.invite }),
    {} as ActionState,
  );
  const { setTearing } = useTearOff();

  // The Count me in moment: while the join is on its way, the next tab tears off the
  // flyer (spots-bar.tsx), with a short buzz where the browser supports it. If the
  // join fails the tab comes back.
  useEffect(() => {
    setTearing(pending);
    if (pending && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(12);
    }
  }, [pending, setTearing]);

  // The button pressed is replaced by the result, so focus would fall to the page
  // and nothing would be said. When the person's own join or leave changes the
  // status, move focus to what replaced it: the result, or the join button after
  // leaving. A change from a background refresh leaves focus where it is.
  const target = useRef<HTMLElement | null>(null);
  const focusTarget = (el: HTMLElement | null) => {
    target.current = el;
  };
  const [leavePending, startLeave] = useTransition();
  const busy = pending || leavePending;
  const acted = useRef(false);
  const shown = useRef(props.status);
  useEffect(() => {
    if (busy) acted.current = true;
  }, [busy]);
  useEffect(() => {
    if (shown.current !== props.status && acted.current) {
      acted.current = false;
      target.current?.focus();
    }
    shown.current = props.status;
  }, [props.status]);
  // Once the join or leave has finished, whatever it did or didn't change, stop
  // waiting. Declared after the effect above: when the new status arrives in the
  // same commit as the end of the action, that effect runs first.
  useEffect(() => {
    if (!busy) acted.current = false;
  }, [busy]);
  const leaving = { pending: leavePending, start: startLeave };

  if (props.status === 'going') {
    return (
      <div className="flex flex-col gap-3">
        <p
          ref={focusTarget}
          tabIndex={-1}
          className="flex items-center gap-2 text-lg font-bold text-success"
        >
          <CheckCircle aria-hidden weight="fill" className="size-6" />
          {t('event.youreIn')}
        </p>
        <p className="text-sm text-text-muted">{t('event.youreInBody')}</p>
        <a
          href={props.calendarHref}
          className={buttonStyles({
            tone: 'secondary',
            className:
              'self-start focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
          })}
        >
          <CalendarPlus aria-hidden className="size-5" />
          {t('event.addToCalendar')}
        </a>
        <LeaveButton
          eventId={props.eventId}
          slug={props.slug}
          label={t('event.leave')}
          {...leaving}
        />
      </div>
    );
  }

  if (props.status === 'requested') {
    return (
      <div className="flex flex-col gap-3">
        <p
          ref={focusTarget}
          tabIndex={-1}
          role="status"
          className="rounded-hand bg-surface-muted px-4 py-3 shadow-card text-sm font-medium text-text"
        >
          {t('event.requestSent')}
        </p>
        <LeaveButton
          eventId={props.eventId}
          slug={props.slug}
          label={t('event.withdraw')}
          {...leaving}
        />
      </div>
    );
  }

  if (props.status === 'declined') {
    return <p className="text-sm text-text-muted">{t('event.requestDeclined')}</p>;
  }

  if (props.full) {
    return (
      <Button size="lg" isDisabled block>
        {/* Free events have no waitlist; only paid ones do. */}
        {t('event.fullFree')}
      </Button>
    );
  }

  return (
    <ActionForm action={action} state={state} className="flex flex-col gap-4">
      <FormError message={state.error && tDynamic(state.error)} />
      {props.mode === 'approval' && (
        <TextField name="note" maxLength={280} className="flex flex-col gap-1.5">
          <Label className="text-sm font-semibold text-text">{t('event.requestNoteLabel')}</Label>
          <TextArea
            rows={3}
            placeholder={t('event.requestNotePlaceholder')}
            className="w-full rounded-md border-2 border-border-strong bg-surface px-4 py-3 text-base text-text outline-none data-[focused]:border-info"
          />
          <FieldError className="text-sm text-danger" />
        </TextField>
      )}
      <Button ref={focusTarget} type="submit" size="lg" block isDisabled={pending}>
        {props.mode === 'approval' ? t('event.sendRequest') : t('event.commit')}
      </Button>
    </ActionForm>
  );
}
