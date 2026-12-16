'use client';

import { useState, useTransition } from 'react';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FormError, TextField } from '@/components/fields';
import { useSwapFocus } from '@/components/swap-focus';
import { deleteAccount } from '../../social-actions';

/**
 * Screen 9.8. Two steps: open the explanation, then type the username to
 * confirm. The action signs the person out and returns to the welcome screen.
 */
export function DeleteAccount({ username }: { username: string }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const { trigger, panel } = useSwapFocus(open);

  if (!open) {
    return (
      <Button ref={trigger} tone="secondary" className="self-start" onPress={() => setOpen(true)}>
        {t('account.deleteButton')}
      </Button>
    );
  }

  const matches = typed.trim().replace(/^@/, '').toLowerCase() === username.toLowerCase();
  return (
    <div
      ref={panel}
      tabIndex={-1}
      role="group"
      aria-labelledby="delete-account-title"
      className="flex flex-col gap-4 rounded-md bg-danger-surface p-4"
    >
      <p id="delete-account-title" className="text-lg font-bold text-text">
        {t('account.deleteTitle')}
      </p>
      <p className="text-sm text-text">{t('account.deleteBody')}</p>
      <p className="text-sm text-text">{t('account.deletePhotos')}</p>
      <FormError message={error} />
      <TextField
        label={t('account.typeToConfirm', { username })}
        value={typed}
        onChange={setTyped}
        autoComplete="off"
      />
      <div className="flex flex-wrap gap-2">
        <Button
          tone="secondary"
          isDisabled={!matches || pending}
          onPress={() =>
            start(async () => {
              const res = await deleteAccount();
              if (res?.error) setError(tDynamic(res.error));
            })
          }
        >
          {t('account.deleteConfirm')}
        </Button>
        <Button
          tone="quiet"
          onPress={() => {
            setOpen(false);
            setTyped('');
          }}
        >
          {t('account.keep')}
        </Button>
      </div>
    </div>
  );
}
