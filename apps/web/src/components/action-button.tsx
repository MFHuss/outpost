'use client';

import { useId, useState, useTransition } from 'react';
import { tDynamic } from '@outpost/i18n';
import { Button, type ButtonProps } from './button';
import { useSwapFocus } from './swap-focus';

type Result = { error?: string; done?: boolean; message?: string };

/**
 * Runs a server action with fixed arguments, with an optional confirm step.
 * Server components pass the action reference and plain arguments.
 */
export function ActionButton<A extends unknown[]>({
  action,
  args,
  children,
  confirm,
  confirmLabel,
  cancelLabel,
  tone,
  className,
  doneText,
  'aria-label': ariaLabel,
}: {
  /** When set, a run that worked replaces the button with this text. */
  doneText?: string;
  /** When the visible text alone doesn't say which row it acts on ("Remove"). */
  'aria-label'?: string;
  action: (...args: A) => Promise<Result | void>;
  args: A;
  children: React.ReactNode;
  /** When set, the first press asks this question before running. */
  confirm?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ButtonProps['tone'];
  className?: string;
}) {
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [done, setDone] = useState(false);
  const { trigger, panel } = useSwapFocus(asking && !!confirm);
  const questionId = useId();

  const run = () =>
    start(async () => {
      const res = (await action(...args)) ?? {};
      setAsking(false);
      if (res.error) setMessage({ text: tDynamic(res.error), error: true });
      else if (res.message) setMessage({ text: tDynamic(res.message), error: false });
      if (!res.error) setDone(true);
    });

  if (done && doneText) {
    return (
      <p role="status" className="text-sm text-text-muted">
        {doneText}
      </p>
    );
  }

  if (asking && confirm) {
    return (
      <div
        ref={panel}
        role="group"
        tabIndex={-1}
        aria-labelledby={questionId}
        className="flex flex-col gap-3 rounded-md bg-surface-muted p-4"
      >
        <p id={questionId} className="text-sm wrap-anywhere text-text">
          {confirm}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button tone="secondary" isDisabled={pending} onPress={run}>
            {confirmLabel ?? children}
          </Button>
          <Button tone="quiet" onPress={() => setAsking(false)}>
            {cancelLabel ?? 'Cancel'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <Button
        ref={trigger}
        tone={tone}
        className={className}
        aria-label={ariaLabel}
        isDisabled={pending}
        onPress={() => (confirm ? setAsking(true) : run())}
      >
        {children}
      </Button>
      {message && (
        <p
          role={message.error ? 'alert' : 'status'}
          className={`text-sm ${message.error ? 'text-danger' : 'text-text-muted'}`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
