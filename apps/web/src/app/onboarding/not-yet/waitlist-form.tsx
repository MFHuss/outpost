'use client';

import { useActionState } from 'react';
import { Form } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Checkbox, FormError, TextField, translateErrors } from '@/components/fields';
import { joinAgeWaitlist } from '../actions';

export function WaitlistForm() {
  const [state, action, pending] = useActionState(joinAgeWaitlist, {});
  if (state.done) {
    return (
      <p role="status" className="rounded-md bg-success-surface px-4 py-3 font-medium text-success">
        {t('onboarding.notYet.waitlistDone')}
      </p>
    );
  }
  const errors = state.fieldErrors ?? {};
  return (
    <Form
      action={action}
      validationErrors={translateErrors(state.fieldErrors, tDynamic)}
      className="flex flex-col gap-5"
    >
      <FormError message={state.error && tDynamic(state.error)} />
      <TextField
        name="email"
        defaultValue={state.values?.email}
        type="email"
        autoComplete="email"
        label={t('onboarding.notYet.waitlistLabel')}
      />
      <Checkbox name="consent" value="on">
        {t('onboarding.notYet.waitlistConsent')}
      </Checkbox>
      {errors.consent && (
        <p role="alert" className="text-sm font-medium text-danger">
          {tDynamic(errors.consent)}
        </p>
      )}
      <Button type="submit" tone="secondary" isDisabled={pending}>
        {t('onboarding.notYet.waitlistSubmit')}
      </Button>
    </Form>
  );
}
