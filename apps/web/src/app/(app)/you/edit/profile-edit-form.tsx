'use client';

import { useActionState, useState } from 'react';
import { FieldError, Input, Label, Text, TextArea, TextField } from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { ActionForm, ActionFormError } from '@/components/action-form';
import { Button } from '@/components/button';
import { InterestsPicker, NeighbourhoodField, NewToCityField } from '@/components/profile-fields';
import { saveProfile } from '../actions';

const box =
  'w-full rounded-md border-2 border-border-strong bg-surface px-4 text-base text-text outline-none data-[focused]:border-info data-[invalid]:border-danger';

export function ProfileEditForm({
  profile,
  interestIds,
  tags,
}: {
  profile: Schemas['ProfileDto'];
  interestIds: string[];
  tags: Schemas['TagDto'][];
}) {
  const [state, action, pending] = useActionState(saveProfile, {});
  const [v, setV] = useState({
    displayName: profile.displayName,
    bio: profile.bio ?? '',
    pronouns: profile.pronouns ?? '',
    neighbourhood: profile.neighbourhood ?? '',
    newToCity: profile.newToCity,
    tagIds: interestIds,
  });
  const set = <K extends keyof typeof v>(k: K, value: (typeof v)[K]) =>
    setV((p) => ({ ...p, [k]: value }));
  const err = (k: string) => {
    const key = state.fieldErrors?.[k];
    return key ? tDynamic(key) : undefined;
  };

  return (
    <ActionForm
      action={action}
      state={state}
      validationBehavior="aria"
      className="flex flex-col gap-6"
    >
      <input type="hidden" name="neighbourhood" value={v.neighbourhood} />
      {v.newToCity && <input type="hidden" name="newToCity" value="on" />}
      {v.tagIds.map((id) => (
        <input key={id} type="hidden" name="tagIds" value={id} />
      ))}

      <TextField
        name="displayName"
        value={v.displayName}
        onChange={(x) => set('displayName', x)}
        maxLength={40}
        isRequired
        isInvalid={!!err('displayName')}
        className="flex flex-col gap-1.5"
      >
        <Label className="text-sm font-semibold text-text">
          {t('onboarding.profile.displayNameLabel')}
        </Label>
        <Input className={`${box} min-h-12`} />
        <FieldError className="text-sm text-danger">{err('displayName')}</FieldError>
      </TextField>

      <TextField
        name="pronouns"
        value={v.pronouns}
        onChange={(x) => set('pronouns', x)}
        maxLength={30}
        className="flex flex-col gap-1.5"
      >
        <Label className="text-sm font-semibold text-text">{t('you.pronounsLabel')}</Label>
        <Input className={`${box} min-h-12`} />
      </TextField>

      <TextField
        name="bio"
        value={v.bio}
        onChange={(x) => set('bio', x)}
        maxLength={200}
        isInvalid={!!err('bio')}
        className="flex flex-col gap-1.5"
      >
        <Label className="text-sm font-semibold text-text">{t('you.bioLabel')}</Label>
        <TextArea rows={3} className={`${box} py-3`} />
        <Text slot="description" className="text-sm text-text-muted">
          {t('you.bioHelp')} ({v.bio.length} / 200)
        </Text>
        <FieldError className="text-sm text-danger">{err('bio')}</FieldError>
      </TextField>

      <NeighbourhoodField
        value={v.neighbourhood}
        onChange={(x) => set('neighbourhood', x)}
        errorMessage={err('neighbourhood')}
      />
      <NewToCityField value={v.newToCity} onChange={(x) => set('newToCity', x)} />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-bold text-text">{t('onboarding.interests.title')}</h2>
        <InterestsPicker tags={tags} selected={v.tagIds} onChange={(x) => set('tagIds', x)} />
      </section>

      <ActionFormError state={state} />
      <Button type="submit" size="lg" isDisabled={pending} className="self-start">
        {t('you.save')}
      </Button>
    </ActionForm>
  );
}
