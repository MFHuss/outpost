'use client';

import { useActionState, useState, useTransition } from 'react';
import { FieldError, Input, Label, TextArea, TextField } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import type { Schemas } from '@outpost/api-client';
import { ActionForm } from '@/components/action-form';
import { Button } from '@/components/button';
import { PersonChip } from '@/components/person-chip';
import { shortDateTime } from '@/lib/format';
import { lookupUser, setUserSuspended } from './actions';
import { StaffMessageLine, type StaffMessage } from './staff-message';

type User = Schemas['AdminUserDto'];

/** Screen 11.6, user lookup. The API writes an audit entry for every search. */
export function UserLookup() {
  const [state, action, pending] = useActionState(lookupUser, {});

  return (
    <div className="flex flex-col gap-4">
      <ActionForm
        action={action}
        state={state}
        className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card"
      >
        <p className="rounded-hand bg-surface-muted px-4 py-3 shadow-card text-sm text-text">
          {t('admin.lookupLogged')}
        </p>
        <StaffMessageLine message={state.error ? { key: state.error, error: true } : undefined} />
        <TextField name="q" isRequired maxLength={200} className="flex flex-col gap-1.5">
          <Label className="text-sm font-semibold text-text">{t('admin.lookup')}</Label>
          <Input className="min-h-12 w-full rounded-md border-2 border-border-strong bg-surface px-4 text-base text-text outline-none data-[focused]:border-info data-[invalid]:border-danger" />
          {/* React Aria holds back the browser's own message, so say it here. */}
          <FieldError className="text-sm font-medium text-danger">
            {t('admin.lookupRequired')}
          </FieldError>
        </TextField>
        <Button type="submit" tone="secondary" isDisabled={pending} className="self-start">
          {t('admin.search')}
        </Button>
      </ActionForm>

      {state.done && state.users?.length === 0 && (
        <p role="status" className="rounded-hand bg-surface p-5 text-text-muted shadow-card">
          {t('admin.noUsers')}
        </p>
      )}
      {state.users && state.users.length > 0 && (
        <ul className="flex flex-col gap-3">
          {state.users.map((u) => (
            <UserCard key={u.id} user={u} />
          ))}
        </ul>
      )}
    </div>
  );
}

function UserCard({ user }: { user: User }) {
  const [status, setStatus] = useState(user.status);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<StaffMessage>();
  const [pending, start] = useTransition();
  const suspended = status === 'suspended';

  const run = () => {
    if (note.trim().length < 3) {
      setMessage({ key: 'admin.noteRequired', error: true });
      return;
    }
    start(async () => {
      const res = await setUserSuspended(user.id, !suspended, note.trim());
      if (res.error) {
        setMessage({ key: res.error, error: true });
        return;
      }
      setStatus(suspended ? 'active' : 'suspended');
      setNote('');
      setMessage({ key: 'admin.done', error: false });
    });
  };

  return (
    <li className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card">
      <PersonChip
        person={{ name: user.person.displayName, avatarUrl: user.person.avatarUrl ?? undefined }}
        detail={`@${user.person.username}`}
      />
      <div className="grid grid-cols-1 gap-1 text-sm text-text sm:grid-cols-2">
        <p>{user.email}</p>
        <p className={suspended ? 'font-semibold text-danger' : ''}>
          {tDynamic(`admin.status.${status}`)}
          {user.roles.length > 0 && ` · ${user.roles.join(', ')}`}
        </p>
        <p className="text-text-muted">
          {t('admin.joined', { date: shortDateTime(user.createdAt) })}
        </p>
        <p className="text-text-muted">
          {t('admin.hosted', { count: user.hosted })} ·{' '}
          {t('admin.reportsAgainst', { count: user.reportsAgainst })}
        </p>
      </div>

      {status !== 'deleted' && (
        <div className="flex flex-col gap-3 border-t border-border pt-3">
          <TextField
            value={note}
            onChange={setNote}
            maxLength={1000}
            className="flex flex-col gap-1.5"
          >
            <Label className="text-sm font-semibold text-text">{t('admin.reasonLabel')}</Label>
            <TextArea
              rows={2}
              className="w-full rounded-md border-2 border-border-strong bg-surface px-4 py-3 text-base text-text outline-none data-[focused]:border-info"
            />
          </TextField>
          <Button tone="secondary" isDisabled={pending} onPress={run} className="self-start">
            {suspended ? t('admin.restoreUser') : t('admin.suspendUser')}
          </Button>
          <StaffMessageLine message={message} />
        </div>
      )}
    </li>
  );
}
