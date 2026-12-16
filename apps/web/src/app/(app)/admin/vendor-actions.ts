'use server';

import { revalidatePath } from 'next/cache';
import type { Schemas } from '@outpost/api-client';
import { vendorCreateSchema, vendorUpdateSchema } from '@outpost/validation';
import { errorKey, serverApi } from '@/lib/api';
import { STAFF_LOCKED, staffConsoleIsOpen } from '@/lib/staff-guard';
import { sameAddress } from '@/lib/vendor-contact';

// The Venues tab (ADR 0049): staff add a venue's contact after checking it by a
// route they found themselves. Each action checks the console is unlocked
// (ADR 0054); the API checks the admin role again.

export interface VendorFormState {
  error?: string;
  fieldErrors?: Record<string, string>;
  done?: boolean;
  vendor?: Schemas['VendorAdminDto'];
}

const FIELD_KEYS: Record<string, string> = {
  name: 'errors.form.checkFields',
  contactEmail: 'errors.form.checkFields',
  checkNote: 'errors.form.checkFields',
  checkMethod: 'errors.form.checkFields',
};

function fieldErrors(issues: { path: PropertyKey[] }[]): VendorFormState {
  const fields: Record<string, string> = {};
  for (const issue of issues) {
    const name = String(issue.path[0] ?? '');
    if (name === 'venueIds') fields.venueIds = 'adminVenues.needsPlace';
    else if (FIELD_KEYS[name]) fields[name] = FIELD_KEYS[name];
  }
  return Object.keys(fields).length ? { fieldErrors: fields } : { error: 'errors.generic' };
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
export async function createVendor(
  _prev: VendorFormState,
  form: FormData,
): Promise<VendorFormState> {
  if (!(await staffConsoleIsOpen())) return { error: STAFF_LOCKED };
  const parsed = vendorCreateSchema.safeParse({
    name: text(form, 'name'),
    venueIds: form.getAll('venueId').map(String),
    contactEmail: text(form, 'contactEmail'),
    checkMethod: text(form, 'checkMethod'),
    checkNote: text(form, 'checkNote'),
  });
  if (!parsed.success) return fieldErrors(parsed.error.issues);
  const api = await serverApi();
  const { data, error } = await api.POST('/v1/admin/vendors', { body: parsed.data });
  if (!data) return { error: errorKey(error) };
  revalidatePath('/admin');
  return { done: true, vendor: data };
}

export async function updateVendor(
  current: { id: string; contactEmail: string | null; status: string },
  _prev: VendorFormState,
  form: FormData,
): Promise<VendorFormState> {
  if (!(await staffConsoleIsOpen())) return { error: STAFF_LOCKED };
  const status = text(form, 'status');
  // Suspending closes every open request, so it needs its own tick.
  if (
    status === 'suspended' &&
    current.status !== 'suspended' &&
    form.get('confirmSuspend') !== 'on'
  ) {
    return { fieldErrors: { confirmSuspend: 'adminVenues.suspendNeedsConfirm' } };
  }
  const contact = text(form, 'contactEmail');
  const contactChanged = !sameAddress(contact, current.contactEmail);
  const parsed = vendorUpdateSchema.safeParse({
    name: text(form, 'name'),
    venueIds: form.getAll('venueId').map(String),
    status: status || undefined,
    ...(contactChanged && {
      contactEmail: contact || null,
      checkMethod: text(form, 'checkMethod') || undefined,
      checkNote: text(form, 'checkNote') || undefined,
    }),
  });
  if (!parsed.success) return fieldErrors(parsed.error.issues);
  if (contactChanged && contact && (!parsed.data.checkMethod || !parsed.data.checkNote)) {
    return {
      error: 'errors.api.check_required',
      fieldErrors: { checkNote: 'errors.api.check_required' },
    };
  }
  const api = await serverApi();
  const { data, error } = await api.PATCH('/v1/admin/vendors/{id}', {
    params: { path: { id: current.id } },
    body: parsed.data,
  });
  if (!data) return { error: errorKey(error) };
  revalidatePath('/admin');
  return { done: true, vendor: data };
}
