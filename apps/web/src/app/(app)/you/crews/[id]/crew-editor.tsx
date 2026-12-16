'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Avatar } from '@/components/person-chip';
import { useKeepFocusInList, useSwapFocus } from '@/components/swap-focus';
import { deleteCrew, setCrewMember } from '../../../social-actions';
import { SectionHeading } from '@/components/board';

type Person = Schemas['PersonDto'];

function Row({ person, children }: { person: Person; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <span className="flex min-w-0 items-center gap-3">
        <Avatar person={{ name: person.displayName, avatarUrl: person.avatarUrl ?? undefined }} />
        <span className="truncate font-semibold text-text">{person.displayName}</span>
      </span>
      {children}
    </li>
  );
}

/** Members must be friends: the add list only offers friends, and the API checks too. */
export function CrewEditor({ crew, friends }: { crew: Schemas['CrewDto']; friends: Person[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { trigger, panel } = useSwapFocus(confirmDelete);

  const inCrew = new Set(crew.members.map((m) => m.username));
  const addable = friends.filter((f) => !inCrew.has(f.username));
  // Remove and Add take their own row away; keep focus in the list they left.
  const membersList = useKeepFocusInList(crew.members);
  const addList = useKeepFocusInList(addable.map((f) => f.username).join());

  const change = (username: string, add: boolean) =>
    start(async () => {
      const res = await setCrewMember(crew.id, username, add);
      setError(res.error && tDynamic(res.error));
      router.refresh();
    });

  const remove = () =>
    start(async () => {
      const res = await deleteCrew(crew.id);
      if (res.error) return setError(tDynamic(res.error));
      router.push('/you/crews');
    });

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <p
          role="alert"
          className="rounded-md bg-danger-surface px-4 py-3 text-sm font-medium text-danger"
        >
          {error}
        </p>
      )}

      <section
        ref={membersList}
        tabIndex={-1}
        aria-labelledby="crew-members"
        className="flex flex-col gap-2 rounded-hand bg-surface p-5 shadow-card outline-none"
      >
        <SectionHeading id="crew-members">{t('crews.inCrew')}</SectionHeading>
        {crew.members.length === 0 ? (
          <p data-list-empty tabIndex={-1} className="text-text-muted outline-none">
            {t('crews.noMembers')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {crew.members.map((m) => (
              <Row key={m.username} person={m}>
                <Button
                  tone="quiet"
                  isDisabled={pending}
                  aria-label={t('crews.removePerson', { name: m.displayName })}
                  onPress={() => change(m.username, false)}
                >
                  {t('crews.remove')}
                </Button>
              </Row>
            ))}
          </ul>
        )}
      </section>

      <section
        ref={addList}
        tabIndex={-1}
        aria-labelledby="crew-add"
        className="flex flex-col gap-2 rounded-hand bg-surface p-5 shadow-card outline-none"
      >
        <SectionHeading id="crew-add">{t('crews.add')}</SectionHeading>
        {friends.length === 0 ? (
          <p className="text-text-muted">{t('crews.noFriends')}</p>
        ) : addable.length === 0 ? (
          <p data-list-empty tabIndex={-1} className="text-text-muted outline-none">
            {t('crews.allIn')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {addable.map((f) => (
              <Row key={f.username} person={f}>
                <Button
                  tone="secondary"
                  isDisabled={pending}
                  aria-label={t('crews.addPerson', { name: f.displayName })}
                  onPress={() => change(f.username, true)}
                >
                  {t('crews.add')}
                </Button>
              </Row>
            ))}
          </ul>
        )}
      </section>

      {confirmDelete ? (
        <div
          ref={panel}
          role="group"
          tabIndex={-1}
          aria-labelledby="crew-delete-question"
          className="flex flex-col gap-3 rounded-md bg-surface-muted p-4"
        >
          <p id="crew-delete-question" className="text-sm text-text">
            {t('crews.deleteConfirm', { name: crew.name })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button tone="secondary" isDisabled={pending} onPress={remove}>
              {t('crews.delete')}
            </Button>
            <Button tone="quiet" onPress={() => setConfirmDelete(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          ref={trigger}
          tone="quiet"
          className="self-start px-0"
          onPress={() => setConfirmDelete(true)}
        >
          {t('crews.delete')}
        </Button>
      )}
    </div>
  );
}
