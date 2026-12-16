'use client';

import { useEffect, useRef, type Ref } from 'react';
import { Form, type FormProps } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { FormError } from './fields';

/** What a form's server action returns: a message, errors by field, or neither. */
export interface ActionFormState {
  error?: string;
  fieldErrors?: Record<string, string>;
}

const FOCUSABLE = [
  'input:not([type="hidden"]):not([hidden]):not([tabindex="-1"]):not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'button:not(:disabled)',
  '[tabindex="0"]',
].join(', ');

/** The first field marked invalid, in page order, or the first control inside it. */
export function firstInvalidControl(form: HTMLElement): HTMLElement | null {
  const marked = form.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid]');
  if (!marked) return null;
  if (marked.matches(FOCUSABLE)) return marked;
  return (
    marked.querySelector<HTMLElement>('input[type="radio"]:checked:not(:disabled)') ??
    marked.querySelector<HTMLElement>(FOCUSABLE)
  );
}

const keys = new WeakMap<ActionFormState, number>();
let lastKey = 0;
/** A number per action result, so each new result remounts the alert. */
function submitKey(state: ActionFormState | undefined) {
  if (!state) return 0;
  if (!keys.has(state)) keys.set(state, ++lastKey);
  return keys.get(state);
}

function hasFieldErrors(state: ActionFormState | undefined) {
  return !!state?.fieldErrors && Object.keys(state.fieldErrors).length > 0;
}

/**
 * A react-aria Form for a server action whose state comes from useActionState.
 *
 * React resets a form after every action, whatever the action returns. The
 * react-aria fields answer that reset by putting their mount-time values back
 * into the controlled state, so an error used to wipe what the person typed
 * (and a second save sent the old values). This form cancels the reset, so
 * the values on screen are always the ones that are sent.
 *
 * When the action answers with an error, focus moves to the first field marked
 * invalid, if there is one; otherwise it stays on the button that was pressed.
 */
export function ActionForm({
  state,
  ref,
  ...props
}: FormProps & { state?: ActionFormState; ref?: Ref<HTMLFormElement> }) {
  const own = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const form = own.current;
    if (!form) return;
    // Capture, so this runs before the fields' own reset listeners.
    const keep = (e: Event) => e.preventDefault();
    form.addEventListener('reset', keep, { capture: true });
    return () => form.removeEventListener('reset', keep, { capture: true });
  }, []);

  useEffect(() => {
    if (!(state?.error || hasFieldErrors(state)) || !own.current) return;
    firstInvalidControl(own.current)?.focus();
  }, [state]);

  return (
    <Form
      {...props}
      ref={(node) => {
        own.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      }}
    />
  );
}

/**
 * The outcome of the last submit, shown beside the submit button and announced.
 * Field errors get a short pointer, since each field shows its own message.
 * Remounted for every new state so a repeated message is announced again.
 */
export function ActionFormError({
  state,
  fallback,
}: {
  state?: ActionFormState;
  /** A message from outside the action, such as one carried in the URL. */
  fallback?: string;
}) {
  const message = state?.error
    ? tDynamic(state.error)
    : hasFieldErrors(state)
      ? t('errors.form.checkFields')
      : fallback;
  return <FormError key={submitKey(state)} message={message} />;
}
