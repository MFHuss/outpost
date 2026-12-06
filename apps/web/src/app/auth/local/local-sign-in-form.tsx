'use client';

import { useActionState } from 'react';
import { Form } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FormError, TextField } from '@/components/fields';
import { localSignIn } from './actions';

export function LocalSignInForm() {
  const [state, action, pending] = useActionState(localSignIn, {});
  return (
    <Form action={action} className="flex flex-col gap-5">
      <FormError message={state.error && tDynamic(state.error)} />
      <TextField
        name="email"
        type="email"
        label={t('signIn.emailLabel')}
        autoComplete="email"
        isRequired
        autoFocus
      />
      <Button type="submit" size="lg" isDisabled={pending}>
        {t('signIn.continue')}
      </Button>
    </Form>
  );
}
