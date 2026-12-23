'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { FieldError, Label, Text, TextArea, TextField } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { ANNOUNCEMENT_MAX } from '@outpost/validation';
import { postAnnouncement, type Result } from '@/app/(app)/social-actions';
import { ActionForm } from '@/components/action-form';
import { Button } from '@/components/button';
import { FormError } from '@/components/fields';

/** Screen 6.5: hosts only, short, no replies. */
export function AnnouncementForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState(postAnnouncement.bind(null, slug), {} as Result);
  const [body, setBody] = useState('');
  const last = useRef(state);

  useEffect(() => {
    if (state !== last.current && state.done) setBody('');
    last.current = state;
  }, [state]);

  const fieldError = state.fieldErrors?.body;
  return (
    <ActionForm
      action={action}
      state={state}
      validationBehavior="aria"
      className="flex flex-col gap-3"
    >
      <FormError message={state.error && tDynamic(state.error)} />
      <TextField
        name="body"
        value={body}
        onChange={setBody}
        maxLength={ANNOUNCEMENT_MAX}
        isRequired
        isInvalid={!!fieldError}
        className="flex flex-col gap-1.5"
      >
        <Label className="text-sm font-semibold text-text">{t('community.announce')}</Label>
        <TextArea
          rows={3}
          placeholder={t('community.announcePlaceholder')}
          className="w-full rounded-md border-[1.5px] border-border-strong bg-surface-raised px-4 py-3 text-base text-text outline-none data-[focused]:border-info data-[invalid]:border-danger"
        />
        <Text slot="description" className="text-sm text-text-muted">
          {t('community.announceHelp')} ({body.length} / {ANNOUNCEMENT_MAX})
        </Text>
        <FieldError className="text-sm font-medium text-danger">
          {fieldError && tDynamic(fieldError)}
        </FieldError>
      </TextField>
      <Button
        type="submit"
        tone="secondary"
        className="self-start"
        isDisabled={pending || !body.trim()}
      >
        {t('community.post')}
      </Button>
    </ActionForm>
  );
}
