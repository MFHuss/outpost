'use client';

import { useState, useTransition } from 'react';
import { Label, Text, TextArea, TextField } from 'react-aria-components';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { useSwapFocus } from '@/components/swap-focus';
import { moderate } from './actions';
import { StaffMessageLine, type StaffMessage } from './staff-message';

type Action = 'dismiss' | 'warn' | 'remove_content' | 'suspend' | 'restore';

/** Actions that change something for a person must say why (kept in the audit log). */
const NEEDS_NOTE: Action[] = ['warn', 'remove_content', 'suspend'];

/** Audit-log text when a moderator dismisses or restores without writing a note. Not shown to members. */
const DEFAULT_NOTE: Partial<Record<Action, string>> = {
  dismiss: 'Dismissed with no note.',
  restore: 'Restored with no note.',
};

export function ReportActions({
  reportId,
  targetType,
  canRestore,
  cover = false,
}: {
  reportId: string;
  targetType: 'user' | 'event' | 'community' | 'announcement' | 'recap';
  canRestore: boolean;
  /**
   * The report stands for several photos one person took down (ADR 0050). These
   * buttons act on its own photo only, and warn or suspend would reach the
   * uploader, so they aren't offered.
   */
  cover?: boolean;
}) {
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<StaffMessage>();
  const [confirming, setConfirming] = useState<'remove_content' | 'suspend' | 'abuse'>();
  // Which button asked last, to take focus back when the question closes.
  const [asked, setAsked] = useState<'remove_content' | 'suspend' | 'restore'>();
  const { trigger, panel } = useSwapFocus(!!confirming);
  const [pending, start] = useTransition();

  const run = (action: Action, confirmAbuse = false) => {
    const reason = note.trim() || DEFAULT_NOTE[action] || '';
    if (NEEDS_NOTE.includes(action) && note.trim().length < 3) {
      setMessage({ key: 'admin.noteRequired', error: true });
      return;
    }
    // Taking something offline for everyone gets a second press.
    if ((action === 'remove_content' || action === 'suspend') && confirming !== action) {
      setMessage(undefined);
      setConfirming(action);
      setAsked(action);
      return;
    }
    setConfirming(undefined);
    start(async () => {
      const res = confirmAbuse
        ? await moderate(reportId, action, reason, { confirmAbuse })
        : await moderate(reportId, action, reason);
      // Someone in the photo asked for it to come down: put it back only on purpose.
      if (res.error === 'errors.api.confirm_abuse_required') {
        setMessage(undefined);
        setAsked('restore');
        setConfirming('abuse');
        return;
      }
      // Restoring content never lifts a suspension of the person behind it (E019).
      const done =
        action === 'restore' && targetType !== 'user'
          ? 'admin.restoredContentOnly'
          : (res.message ?? 'admin.done');
      setMessage(res.error ? { key: res.error, error: true } : { key: done, error: false });
    });
  };

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-3">
      {cover && (
        <div className="flex flex-col gap-1 text-sm text-text">
          <p>{t('admin.coverPlainAction')}</p>
          <p>{t('admin.coverRestoreOne')}</p>
          <p>{t('admin.coverNoWarn')}</p>
        </div>
      )}
      <TextField value={note} onChange={setNote} maxLength={1000} className="flex flex-col gap-1.5">
        <Label className="text-sm font-semibold text-text">{t('admin.reasonLabel')}</Label>
        <TextArea
          rows={2}
          className="w-full rounded-md border-2 border-border-strong bg-surface px-4 py-3 text-base text-text outline-none data-[focused]:border-info"
        />
        <Text slot="description" className="text-sm text-text-muted">
          {t('admin.noteHelp')}
        </Text>
      </TextField>
      {confirming ? (
        <div
          ref={panel}
          role="group"
          tabIndex={-1}
          aria-labelledby={`${reportId}-confirm`}
          className="flex flex-col gap-2"
        >
          <p id={`${reportId}-confirm`} className="font-semibold text-text">
            {confirming === 'abuse'
              ? t('admin.confirmAbuse')
              : confirming === 'suspend'
                ? t('admin.confirmSuspend')
                : t('admin.confirmRemove')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              isDisabled={pending}
              onPress={() => (confirming === 'abuse' ? run('restore', true) : run(confirming))}
            >
              {confirming === 'abuse' ? t('admin.confirmAbuseYes') : t('admin.confirm')}
            </Button>
            <Button tone="secondary" onPress={() => setConfirming(undefined)}>
              {t('admin.keep')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <>
            <Button tone="secondary" isDisabled={pending} onPress={() => run('dismiss')}>
              {t('admin.dismiss')}
            </Button>
            {!cover && (
              <Button tone="secondary" isDisabled={pending} onPress={() => run('warn')}>
                {t('admin.warn')}
              </Button>
            )}
            {targetType !== 'user' && (
              <Button
                ref={asked === 'remove_content' ? trigger : undefined}
                tone="secondary"
                isDisabled={pending}
                onPress={() => run('remove_content')}
              >
                {t('admin.remove')}
              </Button>
            )}
            {!cover && (
              <Button
                ref={asked === 'suspend' ? trigger : undefined}
                tone="secondary"
                isDisabled={pending}
                onPress={() => run('suspend')}
              >
                {t('admin.suspend')}
              </Button>
            )}
          </>
          {canRestore && (
            <Button
              ref={asked === 'restore' ? trigger : undefined}
              tone="quiet"
              isDisabled={pending}
              onPress={() => run('restore')}
            >
              {t('admin.restore')}
            </Button>
          )}
        </div>
      )}
      <StaffMessageLine message={message} />
    </div>
  );
}
