'use client';

import { useActionState, useState } from 'react';
import { Form } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { Button } from '@/components/button';
import { FormError, TextField, translateErrors } from '@/components/fields';
import { LinkButton } from '@/components/link-button';
import { PhotoUpload, type PhotoValue } from '@/components/photo-upload';
import { saveProfileWithPhoto } from './actions';

export function ProfileForm() {
  const [state, action, pending] = useActionState(saveProfileWithPhoto, {});
  const [photo, setPhoto] = useState<PhotoValue | null>(null);

  // The profile saved but the photo couldn't be attached: say so and move on.
  if (state.done) {
    return (
      <div className="flex flex-col gap-6">
        <FormError message={state.error && tDynamic(state.error)} />
        <p className="text-sm text-text-muted">{t('onboarding.profile.photoLater')}</p>
        <LinkButton href="/onboarding/area" size="lg">
          {t('privateInterests.continue')}
        </LinkButton>
      </div>
    );
  }

  return (
    <Form
      action={action}
      validationErrors={translateErrors(state.fieldErrors, tDynamic)}
      className="flex flex-col gap-6"
    >
      <FormError message={state.error && tDynamic(state.error)} />
      {photo && photo.status !== 'rejected' && (
        <input type="hidden" name="avatarMediaId" value={photo.mediaId} />
      )}
      <TextField
        name="displayName"
        defaultValue={state.values?.displayName}
        label={t('onboarding.profile.displayNameLabel')}
        autoComplete="given-name"
        maxLength={40}
        isRequired
        autoFocus
      />
      <TextField
        name="username"
        defaultValue={state.values?.username}
        label={t('onboarding.profile.usernameLabel')}
        description={t('onboarding.profile.usernameHelp')}
        autoComplete="username"
        maxLength={24}
        isRequired
      />
      <PhotoUpload
        purpose="avatar"
        shape="round"
        value={photo}
        onChange={setPhoto}
        label={t('onboarding.profile.photoLabel')}
        help={t('photo.avatarHelp')}
      />
      {!photo && <p className="text-sm text-text-muted">{t('onboarding.profile.photoLater')}</p>}
      <Button type="submit" size="lg" isDisabled={pending}>
        {t('onboarding.profile.submit')}
      </Button>
    </Form>
  );
}
