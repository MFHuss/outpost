'use client';

import { useActionState } from 'react';
import { Form } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { DateField, FormError, translateErrors } from '@/components/fields';
import { submitDateOfBirth } from '../actions';

export function AgeForm() {
  const [state, action, pending] = useActionState(submitDateOfBirth, {});
  return (
    <Form
      action={action}
      validationErrors={translateErrors(state.fieldErrors, tDynamic)}
      className="flex flex-col gap-6"
    >
      <FormError message={state.error && tDynamic(state.error)} />
      <DateField name="dateOfBirth" label={t('onboarding.age.label')} isRequired autoFocus />
      <Button type="submit" size="lg" isDisabled={pending}>
        {t('onboarding.age.submit')}
      </Button>
    </Form>
  );
}
