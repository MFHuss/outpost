'use client';

import { useActionState, useTransition } from 'react';
import type { PolicyStatus } from '@outpost/validation';
import { t, tDynamic } from '@outpost/i18n';
import { acceptPolicies, putOffPolicies } from '@/app/(app)/policy-actions';
import { askKey, statementKey } from '@/lib/policy-ask';
import { Button } from './button';
import { FormError } from './fields';
import { PolicyLinks } from './policy-links';

/** The versions to answer about, "I agree", and (over a page, not in Settings) "Not now". */
export function PolicyAnswer({ asks, notNow }: { asks: PolicyStatus[]; notNow?: boolean }) {
  const [state, accept, accepting] = useActionState(acceptPolicies, {});
  const [puttingOff, start] = useTransition();
  const busy = accepting || puttingOff;

  // Read at the press, with the query: an invite link has to survive signing in again.
  const submit = (formData: FormData) => {
    formData.set('path', window.location.pathname + window.location.search);
    accept(formData);
  };

  return (
    <form action={submit} className="flex flex-col gap-4">
      {asks.map((p) => (
        <input key={askKey(p)} type="hidden" name="policy" value={askKey(p)} />
      ))}
      <PolicyLinks asks={asks} />
      <FormError message={state.error && tDynamic(state.error)} />
      <p className="text-text">{t(statementKey(asks))}</p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="lg" isDisabled={busy}>
          {t('policies.agree')}
        </Button>
        {notNow && (
          <Button
            tone="secondary"
            size="lg"
            isDisabled={busy}
            onPress={() => {
              const formData = new FormData();
              for (const p of asks) formData.append('policy', askKey(p));
              start(() => putOffPolicies(formData));
            }}
          >
            {t('policies.notNow')}
          </Button>
        )}
      </div>
      {notNow && <p className="text-sm text-text-muted">{t('policies.notNowHelp')}</p>}
    </form>
  );
}
