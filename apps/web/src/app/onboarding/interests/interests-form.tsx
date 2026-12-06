'use client';

import { useActionState, useState } from 'react';
import { Form } from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FormError } from '@/components/fields';
import { InterestsPicker } from '@/components/profile-fields';
import { finishOnboarding, saveInterests } from '../../(app)/you/actions';

export function InterestsForm({ tags }: { tags: Schemas['TagDto'][] }) {
  const [state, action, pending] = useActionState(saveInterests, {});
  const [selected, setSelected] = useState<string[]>([]);
  const error = state.error ?? state.fieldErrors?.tagIds;
  return (
    <Form action={action} className="flex flex-col gap-6">
      {selected.map((id) => (
        <input key={id} type="hidden" name="tagIds" value={id} />
      ))}
      <FormError message={error && tDynamic(error)} />
      <InterestsPicker tags={tags} selected={selected} onChange={setSelected} />
      {selected.length === 0 && (
        <p className="text-sm text-text-muted">{t('onboarding.interests.none')}</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" isDisabled={pending || selected.length === 0}>
          {t('onboarding.interests.submit')}
        </Button>
        <Button type="submit" formAction={finishOnboarding} tone="quiet">
          {t('onboarding.interests.skip')}
        </Button>
      </div>
    </Form>
  );
}
