'use client';

import { useActionState, useState } from 'react';
import { t, tDynamic } from '@outpost/i18n';
import { ActionForm } from '@/components/action-form';
import { Button } from '@/components/button';
import { FormError, TextField } from '@/components/fields';
import { createCrew, type Result } from '../../social-actions';

export function CreateCrewForm() {
  const [state, action, pending] = useActionState(createCrew, {} as Result);
  // A made crew empties the form by starting it again. An error keeps what was typed.
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (state !== seen) {
    setSeen(state);
    if (state.done) setRound((r) => r + 1);
  }

  return (
    <ActionForm key={round} action={action} state={state} className="flex flex-col gap-4">
      <FormError message={state.error && tDynamic(state.error)} />
      <TextField name="name" label={t('crews.nameLabel')} maxLength={40} isRequired />
      <Button type="submit" isDisabled={pending} className="self-start">
        {t('crews.create')}
      </Button>
    </ActionForm>
  );
}
