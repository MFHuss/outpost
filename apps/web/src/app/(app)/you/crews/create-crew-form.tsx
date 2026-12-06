'use client';

import { useActionState, useEffect, useRef } from 'react';
import { Form } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FormError, TextField } from '@/components/fields';
import { createCrew, type Result } from '../../social-actions';

export function CreateCrewForm() {
  const [state, action, pending] = useActionState(createCrew, {} as Result);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.done) form.current?.reset();
  }, [state]);

  return (
    <Form ref={form} action={action} className="flex flex-col gap-4">
      <FormError message={state.error && tDynamic(state.error)} />
      <TextField name="name" label={t('crews.nameLabel')} maxLength={40} isRequired />
      <Button type="submit" isDisabled={pending} className="self-start">
        {t('crews.create')}
      </Button>
    </Form>
  );
}
