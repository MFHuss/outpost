'use client';

import { useActionState } from 'react';
import { Form } from 'react-aria-components';
import type { PolicyStatus } from '@outpost/validation';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { Checkbox, DateField, FormError, translateErrors } from '@/components/fields';
import { PolicyLinks } from '@/components/policy-links';
import { askKey, putOffValue, statementKey } from '@/lib/policy-ask';
import { submitDateOfBirth } from '../actions';

export function AgeForm({ asks }: { asks: PolicyStatus[] }) {
  const [state, action, pending] = useActionState(submitDateOfBirth, {});
  return (
    <Form
      action={action}
      validationErrors={translateErrors(state.fieldErrors, tDynamic)}
      className="flex flex-col gap-6"
    >
      <FormError message={state.error && tDynamic(state.error)} />
      <DateField name="dateOfBirth" label={t('onboarding.age.label')} isRequired autoFocus />
      {asks.length > 0 && (
        <div className="flex flex-col gap-3">
          <PolicyLinks asks={asks} />
          {/* Never ticked for them, and cleared when a newer version comes in. */}
          <Checkbox key={putOffValue(asks)} name="agree" value="on">
            {t(statementKey(asks))}
          </Checkbox>
          {asks.map((p) => (
            <input key={askKey(p)} type="hidden" name="policy" value={askKey(p)} />
          ))}
          {state.fieldErrors?.agree && (
            <p role="alert" className="text-sm font-medium text-danger">
              {tDynamic(state.fieldErrors.agree)}
            </p>
          )}
        </div>
      )}
      <Button type="submit" size="lg" isDisabled={pending}>
        {t('onboarding.age.submit')}
      </Button>
    </Form>
  );
}
