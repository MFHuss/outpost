'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { FieldError, Label, TextArea, TextField } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { ActionForm, ActionFormError } from '@/components/action-form';
import { Button } from '@/components/button';
import { FormError } from '@/components/fields';
import { useSwapFocus } from '@/components/swap-focus';
import { venueAsk, withdrawVenueRequest, type VenueAskState } from '../../venue-actions';

const NOTE_MAX = 280;

/**
 * The request's status line. When it changes after an action (asked, withdrawn),
 * the control that was pressed is gone, so focus moves here and it is read out.
 */
/** Set when the host sends a request: the status line that then first appears takes focus. */
let justSent = false;

export function VenueStatus({ id, text }: { id: string; text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const seen = useRef<string | null>(null);
  useEffect(() => {
    const first = seen.current === null;
    const changed = !first && seen.current !== id;
    seen.current = id;
    if (!changed && !(first && justSent)) return;
    justSent = false;
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus();
  }, [id]);
  return (
    <p ref={ref} tabIndex={-1} role="status" className="font-semibold text-text outline-none">
      {text}
    </p>
  );
}

/** "Ask the venue", then the form: note, share email, the API's preview, send. */
export function AskVenue({ eventId, slug }: { eventId: string; slug: string }) {
  const [open, setOpen] = useState(false);
  const { trigger, panel } = useSwapFocus<HTMLHeadingElement>(open);
  const [state, action, pending] = useActionState(
    venueAsk.bind(null, { eventId, slug }),
    {} as VenueAskState,
  );
  const [note, setNote] = useState('');
  const [shareEmail, setShareEmail] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const asked = useRef(false);

  // Opening the form fetches the preview for an empty note, so the host sees it at once.
  useEffect(() => {
    if (!open || asked.current || !form.current) return;
    asked.current = true;
    form.current.requestSubmit(form.current.querySelector<HTMLButtonElement>('[value="preview"]'));
  }, [open]);

  if (!open) {
    return (
      <Button ref={trigger} className="self-start" onPress={() => setOpen(true)}>
        {t('venueBooking.ask')}
      </Button>
    );
  }

  const preview = state.preview;
  const stale =
    !!preview && (state.previewFor?.note !== note || state.previewFor?.shareEmail !== shareEmail);
  const noteError = state.fieldErrors?.note;

  return (
    <ActionForm
      ref={form}
      action={action}
      state={state}
      aria-labelledby="venue-ask-title"
      className="flex flex-col gap-4 rounded-hand bg-surface p-5 shadow-card"
    >
      <h3
        ref={panel}
        id="venue-ask-title"
        tabIndex={-1}
        className="text-lg font-bold text-text outline-none"
      >
        {t('venueBooking.ask')}
      </h3>
      <TextField
        name="note"
        value={note}
        onChange={setNote}
        maxLength={NOTE_MAX}
        isInvalid={!!noteError}
        className="flex flex-col gap-1.5"
      >
        <Label className="text-sm font-semibold text-text">{t('venueBooking.noteLabel')}</Label>
        <TextArea
          rows={2}
          className="w-full rounded-md border-2 border-border-strong bg-surface px-4 py-3 text-base text-text outline-none data-[focused]:border-info"
        />
        <FieldError className="text-sm font-medium text-danger">
          {noteError ? tDynamic(noteError) : null}
        </FieldError>
      </TextField>
      <label className="flex min-h-11 items-center gap-3 text-base text-text">
        <input
          type="checkbox"
          name="shareEmail"
          checked={shareEmail}
          onChange={(e) => setShareEmail(e.target.checked)}
          className="size-5 accent-accent"
        />
        {t('venueBooking.shareEmail')}
      </label>

      <section aria-labelledby="venue-preview-title" className="flex flex-col gap-2">
        <h4 id="venue-preview-title" className="text-base font-bold text-text">
          {t('venueBooking.previewTitle')}
        </h4>
        <div aria-live="polite" className="flex flex-col gap-2">
          {pending && !preview && (
            <p className="text-text-muted">{t('venueBooking.previewLoading')}</p>
          )}
          {preview && !stale && (
            <div className="flex flex-col gap-1 rounded-md border-2 border-dashed border-border-strong bg-surface-muted p-4 text-sm text-text">
              <p className="font-semibold">
                {t('venueBooking.previewSubject', { subject: preview.subject })}
              </p>
              {preview.lines.map((line, i) => (
                // Plain text from the API, exactly as the email has it.
                <p key={i} className="whitespace-pre-line">
                  {line}
                </p>
              ))}
            </div>
          )}
          {stale && <p className="text-text-muted">{t('venueBooking.previewStale')}</p>}
        </div>
        <Button
          type="submit"
          name="intent"
          value="preview"
          tone="secondary"
          isDisabled={pending}
          className="self-start"
        >
          {t('venueBooking.previewShow')}
        </Button>
      </section>

      <p className="text-sm text-text-muted">{t('venueBooking.whatTheySee')}</p>
      <p className="text-sm text-text-muted">{t('venueBooking.noPay')}</p>
      {preview?.warnings.includes('goes_ahead_without_venue') && (
        <p className="text-sm font-semibold text-text">{t('venueBooking.paidWarning')}</p>
      )}
      <ActionFormError state={state} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          name="intent"
          value="send"
          isDisabled={pending || !preview || stale}
          onPress={() => {
            justSent = true;
          }}
        >
          {t('venueBooking.send')}
        </Button>
        <Button tone="secondary" onPress={() => setOpen(false)}>
          {t('venueBooking.close')}
        </Button>
      </div>
    </ActionForm>
  );
}

/** "Withdraw request" with an inline confirm. The status line above takes focus after. */
export function WithdrawVenue({
  eventId,
  slug,
  tellsVenue,
}: {
  eventId: string;
  slug: string;
  tellsVenue: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const { trigger, panel } = useSwapFocus<HTMLParagraphElement>(open);
  if (!open) {
    return (
      <Button ref={trigger} tone="quiet" className="self-start px-0" onPress={() => setOpen(true)}>
        {t('venueBooking.withdraw')}
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-hand border-2 border-dashed border-border-strong bg-surface p-4">
      <p ref={panel} tabIndex={-1} className="font-bold text-text outline-none">
        {t('venueBooking.withdrawConfirm')}
        {tellsVenue && <> {t('venueBooking.withdrawEmail')}</>}
      </p>
      <FormError message={error && tDynamic(error)} />
      <div className="flex flex-wrap gap-2">
        <Button
          isDisabled={pending}
          onPress={() =>
            start(async () => {
              const res = await withdrawVenueRequest({ eventId, slug });
              setError(res.error);
            })
          }
        >
          {t('venueBooking.withdrawYes')}
        </Button>
        <Button tone="secondary" onPress={() => setOpen(false)}>
          {t('venueBooking.withdrawKeep')}
        </Button>
      </div>
    </div>
  );
}
