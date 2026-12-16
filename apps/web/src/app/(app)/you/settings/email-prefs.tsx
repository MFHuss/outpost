'use client';

import { useOptimistic, useTransition } from 'react';
import { t, type MessageKey } from '@outpost/i18n';
import { setEmailPref } from '../actions';
import { Toggle } from './toggle';

/** Keys match NOTIFICATION_KINDS in @outpost/validation and the worker's prefs. */
const PREFS: { key: string; label: MessageKey }[] = [
  { key: 'join_requests', label: 'you.prefJoinRequests' },
  { key: 'request_results', label: 'you.prefRequestResults' },
  { key: 'event_changes', label: 'you.prefEventChanges' },
  { key: 'reminders', label: 'you.prefReminders' },
  { key: 'invites', label: 'you.prefInvites' },
  { key: 'social', label: 'you.prefSocial' },
  { key: 'community_events', label: 'you.prefCommunityEvents' },
  { key: 'after_event', label: 'you.prefAfterEvent' },
];

/**
 * Screen 9.3. Each switch saves as it changes. `prefs` is undefined when the
 * settings could not be read: then no switch is shown at all, because showing
 * them all on would invent choices the person may have turned off.
 */
export function EmailPrefs({ prefs }: { prefs: Record<string, boolean> | undefined }) {
  if (!prefs) return <p className="text-sm text-text-muted">{t('you.prefsLoadFailed')}</p>;
  return <PrefSwitches prefs={prefs} />;
}

function PrefSwitches({ prefs }: { prefs: Record<string, boolean> }) {
  const [optimistic, setOptimistic] = useOptimistic(prefs);
  const [, start] = useTransition();
  return (
    <ul className="flex flex-col divide-y divide-border">
      {PREFS.map(({ key, label }) => (
        <li key={key} className="py-3">
          <Toggle
            isSelected={optimistic[key] !== false}
            onChange={(on) =>
              start(async () => {
                setOptimistic({ ...optimistic, [key]: on });
                await setEmailPref(key, on);
              })
            }
          >
            {t(label)}
          </Toggle>
        </li>
      ))}
    </ul>
  );
}
