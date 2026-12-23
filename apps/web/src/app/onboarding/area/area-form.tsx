'use client';

import { useActionState, useState } from 'react';
import { t, tDynamic } from '@outpost/i18n';
import { ActionForm } from '@/components/action-form';
import { Button } from '@/components/button';
import { FormError } from '@/components/fields';
import { LinkButton } from '@/components/link-button';
import { NeighbourhoodField, NewToCityField } from '@/components/profile-fields';
import { saveArea } from '../../(app)/you/actions';

export function AreaForm() {
  const [state, action, pending] = useActionState(saveArea, {});
  const [neighbourhood, setNeighbourhood] = useState('');
  const [newToCity, setNewToCity] = useState(false);
  const fieldError = state.fieldErrors?.neighbourhood;
  return (
    <ActionForm
      state={state}
      action={action}
      validationBehavior="aria"
      className="flex flex-col gap-6"
    >
      <input type="hidden" name="neighbourhood" value={neighbourhood} />
      {newToCity && <input type="hidden" name="newToCity" value="on" />}
      <FormError message={state.error && tDynamic(state.error)} />
      <NeighbourhoodField
        value={neighbourhood}
        onChange={setNeighbourhood}
        errorMessage={fieldError && tDynamic(fieldError)}
      />
      <NewToCityField value={newToCity} onChange={setNewToCity} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" isDisabled={pending}>
          {t('onboarding.area.submit')}
        </Button>
        <LinkButton href="/onboarding/interests" tone="quiet">
          {t('onboarding.area.skip')}
        </LinkButton>
      </div>
    </ActionForm>
  );
}
