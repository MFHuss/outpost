'use client';

import { useActionState, useId, useState } from 'react';
import { sameAddress } from '@/lib/vendor-contact';
import { isolate } from '@/lib/venue-link';
import { FieldError, Input, Label, Text, TextArea, TextField } from 'react-aria-components';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { VENDOR_CHECK_METHODS } from '@outpost/validation';
import { ActionForm, ActionFormError } from '@/components/action-form';
import { Button } from '@/components/button';
import { VenuePicker, type PickedVenue } from '@/components/venue-picker';
import { createVendor, updateVendor, type VendorFormState } from './vendor-actions';

type Vendor = Schemas['VendorAdminDto'];
type Place = { id: string; name: string };

const input =
  'min-h-12 w-full rounded-md border-2 border-border-strong bg-surface px-4 py-3 text-base text-text outline-none data-[focused]:border-info';
const labelCls = 'text-sm font-semibold text-text';
const help = 'text-sm text-text-muted';
const err = 'text-sm font-medium text-danger';

function Places({
  places,
  setPlaces,
  error,
}: {
  places: Place[];
  setPlaces: (p: Place[]) => void;
  error?: string;
}) {
  const [pick, setPick] = useState<PickedVenue | null>(null);
  const [added, setAdded] = useState(0);
  return (
    <fieldset className="flex flex-col gap-2" aria-invalid={error ? true : undefined}>
      <legend className={labelCls}>{t('adminVenues.places')}</legend>
      <p className={help}>{t('adminVenues.placesHelp')}</p>
      {places.length === 0 ? (
        <p className={help}>{t('adminVenues.noPlaces')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {places.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2">
              <input type="hidden" name="venueId" value={p.id} />
              <span className="text-text">{isolate(p.name)}</span>
              <Button tone="quiet" onPress={() => setPlaces(places.filter((x) => x.id !== p.id))}>
                {t('adminVenues.removePlace', { name: isolate(p.name) })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {/* A new key after each add: the picker keeps its typed text, so it starts empty again. */}
      <VenuePicker
        key={added}
        value={pick}
        onChange={setPick}
        labelText={t('adminVenues.addPlace')}
        helpText={t('adminVenues.pickHelp')}
      />
      {pick && !places.some((p) => p.id === pick.id) && (
        <Button
          tone="secondary"
          className="self-start"
          onPress={() => {
            setPlaces([...places, { id: pick.id, name: pick.name }]);
            setPick(null);
            setAdded((n) => n + 1);
          }}
        >
          {t('adminVenues.addPlace')}
        </Button>
      )}
      {error && (
        <p role="alert" className={err}>
          {tDynamic(error)}
        </p>
      )}
    </fieldset>
  );
}

function CheckFields({ required, errors }: { required: boolean; errors?: Record<string, string> }) {
  const id = useId();
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className={labelCls}>
          {t('adminVenues.checkMethod')}
        </label>
        <select
          id={id}
          name="checkMethod"
          required={required}
          defaultValue=""
          aria-invalid={errors?.checkMethod ? true : undefined}
          className={input}
        >
          <option value="" disabled>
            {t('adminVenues.checkMethod')}
          </option>
          {VENDOR_CHECK_METHODS.map((m) => (
            <option key={m} value={m}>
              {t(`adminVenues.method.${m}`)}
            </option>
          ))}
        </select>
      </div>
      <TextField
        name="checkNote"
        isRequired={required}
        maxLength={500}
        isInvalid={!!errors?.checkNote}
        className="flex flex-col gap-1.5"
      >
        <Label className={labelCls}>{t('adminVenues.checkNote')}</Label>
        <TextArea rows={2} className={input} />
        <Text slot="description" className={help}>
          {t('adminVenues.checkNoteHelp')}
        </Text>
        <FieldError className={err}>
          {errors?.checkNote ? tDynamic(errors.checkNote) : null}
        </FieldError>
      </TextField>
    </>
  );
}

export function AddVendorForm() {
  const [state, action, pending] = useActionState(createVendor, {} as VendorFormState);
  const [places, setPlaces] = useState<Place[]>([]);
  const fe = state.fieldErrors;
  return (
    <ActionForm
      action={action}
      state={state}
      aria-labelledby="add-vendor-title"
      className="flex flex-col gap-4 rounded-hand bg-surface p-5 shadow-card"
    >
      <h3 id="add-vendor-title" className="text-lg font-bold text-text">
        {t('adminVenues.add')}
      </h3>
      <TextField
        name="name"
        isRequired
        maxLength={120}
        isInvalid={!!fe?.name}
        className="flex flex-col gap-1.5"
      >
        <Label className={labelCls}>{t('adminVenues.name')}</Label>
        <Input className={input} />
        <FieldError className={err}>{fe?.name ? tDynamic(fe.name) : null}</FieldError>
      </TextField>
      <Places places={places} setPlaces={setPlaces} error={fe?.venueIds} />
      <TextField
        name="contactEmail"
        type="email"
        isRequired
        maxLength={254}
        isInvalid={!!fe?.contactEmail}
        className="flex flex-col gap-1.5"
      >
        <Label className={labelCls}>{t('adminVenues.contact')}</Label>
        <Input className={input} />
        <Text slot="description" className={help}>
          {t('adminVenues.contactHelp')}
        </Text>
        <FieldError className={err}>
          {fe?.contactEmail ? tDynamic(fe.contactEmail) : null}
        </FieldError>
      </TextField>
      <CheckFields required errors={fe} />
      <ActionFormError state={state} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" isDisabled={pending}>
          {t('adminVenues.create')}
        </Button>
        {state.done && !pending && (
          <span role="status" className="text-sm font-semibold text-success">
            {t('adminVenues.created')}
          </span>
        )}
      </div>
    </ActionForm>
  );
}

export function EditVendorForm({ vendor }: { vendor: Vendor }) {
  const [state, action, pending] = useActionState(
    updateVendor.bind(null, {
      id: vendor.id,
      contactEmail: vendor.contactEmail,
      status: vendor.status,
    }),
    {} as VendorFormState,
  );
  const [places, setPlaces] = useState<Place[]>(vendor.venues);
  const [contact, setContact] = useState(vendor.contactEmail ?? '');
  const [status, setStatus] = useState(vendor.status);
  const fe = state.fieldErrors;
  const contactChanged = !sameAddress(contact, vendor.contactEmail);
  const id = `vendor-${vendor.id}`;
  return (
    <ActionForm action={action} state={state} className="flex flex-col gap-4">
      <TextField
        name="name"
        defaultValue={vendor.name}
        isRequired
        maxLength={120}
        isInvalid={!!fe?.name}
        className="flex flex-col gap-1.5"
      >
        <Label className={labelCls}>{t('adminVenues.name')}</Label>
        <Input className={input} />
        <FieldError className={err}>{fe?.name ? tDynamic(fe.name) : null}</FieldError>
      </TextField>
      <Places places={places} setPlaces={setPlaces} error={fe?.venueIds} />
      <TextField
        name="contactEmail"
        type="email"
        value={contact}
        onChange={setContact}
        maxLength={254}
        isInvalid={!!fe?.contactEmail}
        className="flex flex-col gap-1.5"
      >
        <Label className={labelCls}>{t('adminVenues.contact')}</Label>
        <Input className={input} />
        <Text slot="description" className={help}>
          {t('adminVenues.contactHelp')}
        </Text>
        <FieldError className={err}>
          {fe?.contactEmail ? tDynamic(fe.contactEmail) : null}
        </FieldError>
      </TextField>
      {contactChanged && contact.trim() && (
        <>
          <p className="text-sm font-semibold text-text">{t('adminVenues.contactChangeNote')}</p>
          <CheckFields required errors={fe} />
        </>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-status`} className={labelCls}>
          {t('adminVenues.status')}
        </label>
        <select
          id={`${id}-status`}
          name="status"
          value={status}
          onChange={(e) => setStatus(e.target.value as Vendor['status'])}
          className={input}
        >
          {(['active', 'paused', 'suspended'] as const).map((s) => (
            <option key={s} value={s}>
              {t(`adminVenues.statusValue.${s}`)}
            </option>
          ))}
        </select>
      </div>
      {status === 'suspended' && vendor.status !== 'suspended' && (
        <div className="flex flex-col gap-1">
          <label className="flex min-h-11 items-center gap-3 text-base text-text">
            <input
              type="checkbox"
              name="confirmSuspend"
              aria-invalid={fe?.confirmSuspend ? true : undefined}
              aria-describedby={fe?.confirmSuspend ? `${id}-suspend-error` : undefined}
              className="size-5 accent-accent"
            />
            {t('adminVenues.suspendConfirm')}
          </label>
          {fe?.confirmSuspend && (
            <p id={`${id}-suspend-error`} role="alert" className={err}>
              {tDynamic(fe.confirmSuspend)}
            </p>
          )}
        </div>
      )}
      <ActionFormError state={state} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" isDisabled={pending}>
          {t('adminVenues.save')}
        </Button>
        {state.done && !pending && (
          <span role="status" className="text-sm font-semibold text-success">
            {t('adminVenues.saved')}
          </span>
        )}
      </div>
    </ActionForm>
  );
}
