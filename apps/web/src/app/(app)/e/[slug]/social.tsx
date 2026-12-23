'use client';

import { useState, useTransition } from 'react';
import { Switch } from 'react-aria-components';
import { Check, UserPlus } from '@phosphor-icons/react';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Avatar } from '@/components/person-chip';
import { useSwapFocus } from '@/components/swap-focus';
import {
  savePerson,
  sendFeedback,
  sendInvites,
  setAttendanceVisibility,
} from '../../social-actions';
import { SectionHeading } from '@/components/surfaces';

type Invitable = {
  person: Schemas['PersonDto'];
  state: 'can_invite' | 'invited' | 'going' | 'muted_you';
};

/** Screen 4.10: pick friends (or a whole crew) to invite. */
export function InviteFriends({
  eventId,
  friends,
  crews,
}: {
  eventId: string;
  friends: Invitable[];
  crews: { id: string; name: string; usernames: string[] }[];
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [states, setStates] = useState(
    () => new Map(friends.map((f) => [f.person.username, f.state])),
  );
  const [message, setMessage] = useState<string>();
  const [pending, start] = useTransition();
  const { trigger, panel } = useSwapFocus<HTMLHeadingElement>(open);

  const send = (input: { usernames?: string[]; crewId?: string }) =>
    start(async () => {
      const res = await sendInvites(eventId, input);
      if (res.error) return setMessage(tDynamic(res.error));
      setMessage(t('invite.sent', { count: res.sent ?? 0 }));
      const sentTo = input.usernames ?? crews.find((c) => c.id === input.crewId)?.usernames ?? [];
      setStates((m) => {
        const next = new Map(m);
        // Someone in the crew who is going already, or muted you, was not sent one.
        for (const u of sentTo) if (next.get(u) === 'can_invite') next.set(u, 'invited');
        return next;
      });
      setPicked([]);
    });

  if (!open) {
    return (
      <Button ref={trigger} tone="secondary" onPress={() => setOpen(true)}>
        <UserPlus aria-hidden className="size-5" />
        {t('invite.title')}
      </Button>
    );
  }
  return (
    <section
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5"
      aria-label={t('invite.title')}
    >
      <h2 ref={panel} tabIndex={-1} className="text-lg font-bold text-text">
        {t('invite.title')}
      </h2>
      <p className="text-sm text-text-muted">{t('invite.body')}</p>
      {friends.length === 0 ? (
        <p className="text-sm text-text-muted">{t('invite.noFriends')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {friends.map((f) => {
            const state = states.get(f.person.username) ?? f.state;
            const on = picked.includes(f.person.username);
            return (
              <li
                key={f.person.username}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1 wrap-anywhere *:max-w-full"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Avatar
                    person={{
                      name: f.person.displayName,
                      avatarUrl: f.person.avatarUrl ?? undefined,
                    }}
                    size="sm"
                  />
                  <span className="text-text">{f.person.displayName}</span>
                </span>
                {state === 'can_invite' ? (
                  <Button
                    tone={on ? 'primary' : 'secondary'}
                    aria-pressed={on}
                    onPress={() =>
                      setPicked((p) =>
                        on ? p.filter((u) => u !== f.person.username) : [...p, f.person.username],
                      )
                    }
                  >
                    {on ? <Check aria-hidden className="size-4" /> : null}
                    {f.person.displayName}
                  </Button>
                ) : (
                  <span className="text-sm text-text-muted">
                    {state === 'invited'
                      ? t('invite.alreadyInvited')
                      : state === 'going'
                        ? t('invite.alreadyGoing')
                        : t('invite.mutedYou')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {crews.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {crews.map((c) => (
            <Button
              key={c.id}
              tone="secondary"
              isDisabled={pending}
              onPress={() => send({ crewId: c.id })}
            >
              {t('invite.crew', { name: c.name })}
            </Button>
          ))}
        </div>
      )}
      {message && (
        <p role="status" className="text-sm text-text-muted">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          isDisabled={pending || picked.length === 0}
          onPress={() => send({ usernames: picked })}
        >
          {t('invite.send')}
        </Button>
        <Button tone="quiet" onPress={() => setOpen(false)}>
          {t('report.cancel')}
        </Button>
      </div>
    </section>
  );
}

/** "Go quietly" on one event (social-model.md, privacy defaults). */
export function GoQuietly({
  eventId,
  slug,
  visibility,
}: {
  eventId: string;
  slug: string;
  visibility: 'friends' | 'quiet' | 'public';
}) {
  const [quiet, setQuiet] = useState(visibility === 'quiet');
  const [error, setError] = useState<string>();
  const [, start] = useTransition();
  // Turning it off goes back to what it was, not always to friends. Saving "quiet" refreshes the
  // page with visibility 'quiet', so the value from before is kept here. The API does not say what
  // it was before: after a reload while quiet, friends only is the safe fallback.
  const [loud, setLoud] = useState<'friends' | 'public'>(
    visibility === 'quiet' ? 'friends' : visibility,
  );
  if (visibility !== 'quiet' && visibility !== loud) setLoud(visibility);
  return (
    <div className="flex flex-col gap-1">
      <Switch
        isSelected={quiet}
        onChange={(on) =>
          start(async () => {
            setError(undefined);
            setQuiet(on);
            const res = await setAttendanceVisibility(eventId, slug, on ? 'quiet' : loud);
            if (res.error) {
              // Never show a setting that wasn't saved.
              setQuiet(!on);
              setError(tDynamic(res.error));
            }
          })
        }
        className="group flex min-h-11 cursor-pointer items-center justify-between gap-4 text-base text-text"
      >
        {t('event.goQuietly')}
        <span
          aria-hidden
          className="flex h-7 w-12 shrink-0 items-center rounded-pill bg-border-strong p-0.5 transition-colors group-data-[selected]:bg-accent group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-offset-2 group-data-[focus-visible]:outline-info"
        >
          <span className="size-6 rounded-pill bg-surface transition-transform group-data-[selected]:translate-x-5" />
        </span>
      </Switch>
      <p className="text-sm text-text-muted">{t('event.goQuietlyHelp')}</p>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

type AtEvent = Schemas['PeopleAtEventDto'];

/** Screens 4.13 and 7.2, shown on the event page once it's over. */
export function AfterEvent({ slug, data }: { slug: string; data: AtEvent }) {
  const [feedback, setFeedback] = useState(data.feedbackGiven);
  const [saved, setSaved] = useState(
    () => new Set(data.people.filter((p) => p.saved).map((p) => p.person.username)),
  );
  const [pending, start] = useTransition();

  return (
    <section
      className="flex flex-col gap-5 rounded-lg bg-accent-surface p-5 forced-colors:border"
      aria-label={t('event.howWasIt')}
    >
      {!feedback ? (
        <div className="flex flex-col gap-3">
          <SectionHeading>{t('event.howWasIt')}</SectionHeading>
          <div className="flex flex-wrap gap-2">
            {[true, false].map((yes) => (
              <Button
                key={String(yes)}
                tone="secondary"
                isDisabled={pending}
                onPress={() =>
                  start(async () => {
                    const res = await sendFeedback(data.eventId, slug, yes);
                    if (!res.error) setFeedback(true);
                  })
                }
              >
                {yes ? t('event.wouldGoAgain') : t('event.wouldNotGoAgain')}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <p role="status" className="text-sm text-text">
          {t('event.feedbackThanks')}
        </p>
      )}
      <div className="flex flex-col gap-3">
        <SectionHeading>{t('event.saveWhoYouMet')}</SectionHeading>
        <p className="text-sm text-text-muted">{t('event.saveWhoYouMetBody')}</p>
        {data.people.length === 0 ? (
          <p className="text-sm text-text-muted">{t('event.nobodyToSave')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.people.map((p) => {
              const isSaved = saved.has(p.person.username);
              return (
                <li key={p.person.username} className="flex items-center justify-between gap-3">
                  <a
                    href={`/u/${p.person.username}`}
                    className="flex items-center gap-2 font-semibold text-text hover:underline"
                  >
                    <Avatar
                      person={{
                        name: p.person.displayName,
                        avatarUrl: p.person.avatarUrl ?? undefined,
                      }}
                      size="sm"
                    />
                    {p.person.displayName}
                  </a>
                  {p.friends ? (
                    <span className="text-sm text-text-muted">{t('people.friends')}</span>
                  ) : isSaved ? (
                    <span className="text-sm text-success">{t('people.saved')}</span>
                  ) : (
                    <Button
                      tone="secondary"
                      isDisabled={pending}
                      onPress={() =>
                        start(async () => {
                          const res = await savePerson(p.person.username, data.eventId);
                          if (!res.error) setSaved((s) => new Set(s).add(p.person.username));
                        })
                      }
                    >
                      {t('people.save')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
