'use client';

import { useState, useTransition } from 'react';
import { t, tDynamic } from '@outpost/i18n';
import { ActionButton } from '@/components/action-button';
import { Button } from '@/components/button';
import { savePerson, setBlocked, setInvitesMuted, unsavePerson } from '../../social-actions';

/**
 * Screen 7.1 actions. Saving is one-way until both people save each other,
 * which makes them friends (social-model.md). Block confirms first (10.2).
 */
export function RelationshipActions({
  username,
  name,
  saved,
  savedMe,
  friends,
  invitesMuted,
}: {
  username: string;
  name: string;
  saved: boolean;
  savedMe: boolean;
  friends: boolean;
  invitesMuted: boolean;
}) {
  const cancel = t('common.cancel');
  return (
    <div className="flex flex-col gap-4">
      {savedMe && !saved && (
        <p className="text-sm wrap-anywhere text-text">{t('people.savedYouNote', { name })}</p>
      )}
      <div className="flex flex-wrap items-start gap-2">
        {saved ? (
          <>
            {!friends && (
              <span className="inline-flex min-h-11 items-center rounded-pill bg-surface-muted px-4 font-semibold text-text">
                {t('people.saved')}
              </span>
            )}
            <ActionButton
              action={unsavePerson}
              args={[username]}
              tone="secondary"
              confirm={t('people.unsaveConfirm', { name })}
              cancelLabel={cancel}
            >
              {t('people.unsave')}
            </ActionButton>
          </>
        ) : (
          <ActionButton action={savePerson} args={[username]}>
            {savedMe ? t('people.saveBack') : t('people.save')}
          </ActionButton>
        )}
      </div>
      <div className="flex flex-wrap items-start gap-x-5 gap-y-2">
        {friends && <MuteInvites username={username} name={name} initial={invitesMuted} />}
        <ActionButton
          action={setBlocked}
          args={[username, true]}
          tone="quiet"
          className="self-start px-0"
          confirm={t('people.blockConfirm', { name })}
          confirmLabel={t('people.block')}
          cancelLabel={cancel}
        >
          {t('people.block')}
        </ActionButton>
      </div>
    </div>
  );
}

function MuteInvites({
  username,
  name,
  initial,
}: {
  username: string;
  name: string;
  initial: boolean;
}) {
  const [muted, setMuted] = useState(initial);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const run = (next: boolean) =>
    start(async () => {
      const res = await setInvitesMuted(username, next);
      if (res.error) return setError(tDynamic(res.error));
      setError(undefined);
      setMuted(next);
    });

  return (
    <div className="flex min-w-0 flex-col gap-1 wrap-anywhere">
      {muted ? (
        <>
          <p role="status" className="text-sm text-text">
            {t('people.mutedInvites', { name })}
          </p>
          <Button
            tone="quiet"
            className="self-start px-0 text-start"
            isDisabled={pending}
            onPress={() => run(false)}
          >
            {t('people.unmuteInvites', { name })}
          </Button>
        </>
      ) : (
        <Button tone="secondary" isDisabled={pending} onPress={() => run(true)}>
          {t('people.muteInvites', { name })}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** 10.2 and 9.7: the way back from a block. */
export function BlockedActions({ username }: { username: string }) {
  return (
    <ActionButton
      action={setBlocked}
      args={[username, false]}
      tone="secondary"
      className="self-start"
    >
      {t('people.unblock')}
    </ActionButton>
  );
}
