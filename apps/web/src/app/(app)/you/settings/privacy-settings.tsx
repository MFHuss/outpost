'use client';

import { useRouter } from 'next/navigation';
import { useOptimistic, useState, useTransition } from 'react';
import { Label, Radio, RadioGroup, Text } from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic, type MessageKey } from '@outpost/i18n';
import { followCommunity, setPrivacy } from '../../social-actions';
import { Toggle } from './toggle';

type Visibility = Schemas['PrivacyDto']['defaultAttendanceVisibility'];

const VISIBILITY: { value: Visibility; label: MessageKey; help: MessageKey }[] = [
  { value: 'friends', label: 'privacy.defaultFriends', help: 'privacy.defaultFriendsHelp' },
  { value: 'public', label: 'privacy.defaultPublic', help: 'privacy.defaultPublicHelp' },
  { value: 'quiet', label: 'privacy.defaultQuiet', help: 'privacy.defaultQuietHelp' },
];

/** The tag categories the API accepts for "go quietly" (identity-communities.md). */
const QUIET: { key: string; label: MessageKey }[] = [
  { key: 'faith', label: 'privacy.quietFaith' },
  { key: 'culture_heritage', label: 'privacy.quietCulture' },
  { key: 'identity', label: 'privacy.quietIdentity' },
  { key: 'language', label: 'privacy.quietLanguage' },
];

function useSaver() {
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ error?: string; message?: string }>, after?: () => void) =>
    start(async () => {
      const res = await fn();
      if (res.error) setMessage({ text: tDynamic(res.error), error: true });
      else setMessage(res.message ? { text: tDynamic(res.message), error: false } : undefined);
      after?.();
    });
  const note = message && (
    <p
      role={message.error ? 'alert' : 'status'}
      className={`text-sm ${message.error ? 'text-danger' : 'text-text-muted'}`}
    >
      {message.text}
    </p>
  );
  return { run, pending, note };
}

/** Screen 9.2: default attendance visibility and "go quietly" by category. */
export function PrivacySettings({ privacy }: { privacy: Schemas['PrivacyDto'] }) {
  const [state, setState] = useOptimistic(privacy);
  const { run, note } = useSaver();

  return (
    <div className="flex flex-col gap-6">
      <RadioGroup
        value={state.defaultAttendanceVisibility}
        onChange={(v) =>
          run(async () => {
            setState({ ...state, defaultAttendanceVisibility: v as Visibility });
            return setPrivacy({ defaultAttendanceVisibility: v as Visibility });
          })
        }
        className="flex flex-col gap-2"
      >
        <Label className="text-base font-semibold text-text">{t('privacy.defaultLabel')}</Label>
        {VISIBILITY.map((o) => (
          <Radio
            key={o.value}
            value={o.value}
            className="group flex min-h-11 cursor-pointer items-start gap-3 py-1 text-base text-text"
          >
            <span
              aria-hidden
              className="mt-0.5 size-5 shrink-0 rounded-pill border-2 border-border-strong group-data-[selected]:border-6 group-data-[selected]:border-accent group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-info"
            />
            <span className="flex flex-col">
              <span className="font-semibold">{t(o.label)}</span>
              <Text slot="description" className="text-sm text-text-muted">
                {t(o.help)}
              </Text>
            </span>
          </Radio>
        ))}
      </RadioGroup>

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-base font-semibold text-text">
          {t('privacy.quietLabel')}
        </legend>
        <ul className="flex flex-col divide-y divide-border">
          {QUIET.map(({ key, label }) => (
            <li key={key} className="py-1">
              <Toggle
                isSelected={state.quietByTagCategory[key] === true}
                onChange={(on) =>
                  run(async () => {
                    setState({
                      ...state,
                      quietByTagCategory: { ...state.quietByTagCategory, [key]: on },
                    });
                    return setPrivacy({ quietByTagCategory: { [key]: on } });
                  })
                }
              >
                {t(label)}
              </Toggle>
            </li>
          ))}
        </ul>
      </fieldset>
      {note}
    </div>
  );
}

/** Screen 9.2: private follows, one switch per community the person follows. */
export function PrivateFollows({ communities }: { communities: Schemas['CommunitySummaryDto'][] }) {
  const router = useRouter();
  const initial = Object.fromEntries(communities.map((c) => [c.slug, c.viewer.privateFollow]));
  const [state, setState] = useOptimistic(initial);
  const { run, note } = useSaver();

  if (communities.length === 0) {
    return <p className="text-sm text-text-muted">{t('privacy.noCommunities')}</p>;
  }
  return (
    <div className="flex flex-col gap-1">
      <ul className="flex flex-col divide-y divide-border">
        {communities.map((c) => (
          <li key={c.slug} className="py-1">
            <Toggle
              isSelected={state[c.slug] === true}
              onChange={(on) =>
                run(
                  async () => {
                    setState({ ...state, [c.slug]: on });
                    return followCommunity(c.slug, on, 'settings');
                  },
                  () => router.refresh(),
                )
              }
            >
              {c.name}
            </Toggle>
          </li>
        ))}
      </ul>
      {note}
    </div>
  );
}
