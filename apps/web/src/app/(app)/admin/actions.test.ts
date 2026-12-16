import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const open = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/staff-guard', () => ({
  STAFF_LOCKED: 'admin.signInAgain.locked',
  staffConsoleIsOpen: async () => open.value,
}));
const api = vi.hoisted(() => ({
  POST: vi.fn(async () => ({ data: {}, response: { ok: true } })),
  GET: vi.fn(async () => ({ data: [] })),
  PATCH: vi.fn(async (...args: [string, { body: Record<string, unknown> }]) => ({
    data: args && {},
  })),
}));
vi.mock('@/lib/api', () => ({
  serverApi: async () => api,
  errorKey: () => 'errors.generic',
}));

const { moderate, setUserSuspended, decideTagRequest, lookupUser } = await import('./actions');
const { updateVendor } = await import('./vendor-actions');

const form = (q: string) => {
  const data = new FormData();
  data.set('q', q);
  return data;
};

beforeEach(() => {
  open.value = false;
  api.POST.mockClear();
  api.GET.mockClear();
});

// An action can be posted to any page that imports it, so each one locks itself.
describe('staff actions while the console is locked', () => {
  it('refuse and never reach the API', async () => {
    const results = [
      await moderate('r1', 'suspend', 'reason'),
      await setUserSuspended('u1', true, 'reason'),
      await decideTagRequest('t1', true),
      await lookupUser({}, form('someone@example.com')),
    ];
    for (const result of results) expect(result).toEqual({ error: 'admin.signInAgain.locked' });
    expect(api.POST).not.toHaveBeenCalled();
    expect(api.GET).not.toHaveBeenCalled();
  });

  it('run when the console is open', async () => {
    open.value = true;
    expect((await moderate('r1', 'dismiss', 'reason')).done).toBe(true);
    expect((await lookupUser({}, form('someone@example.com'))).done).toBe(true);
    expect(api.POST).toHaveBeenCalledTimes(1);
    expect(api.GET).toHaveBeenCalledTimes(1);
  });
});

describe('one photo of a cover report (ADR 0050)', () => {
  const reports = (handledAt: string | null) => ({
    data: [{ id: 'r1', takenDown: [{ recapId: 'p1', handledAt }] }],
  });

  it('reads the report again and sends nothing when someone already looked at the photo', async () => {
    open.value = true;
    api.GET.mockResolvedValueOnce(reports('2026-12-16T15:00:00Z') as never);
    const res = await moderate('r1', 'restore', 'abuse', { recapId: 'p1', confirmAbuse: true });
    expect(res).toEqual({ error: 'admin.handledMeanwhile' });
    expect(api.POST).not.toHaveBeenCalled();
    // A report closed meanwhile is no longer in the open list: the same answer.
    api.GET.mockResolvedValueOnce({ data: [] });
    expect((await moderate('r1', 'dismiss', 'x', { recapId: 'p1' })).error).toBe(
      'admin.handledMeanwhile',
    );
  });

  it('acts when the photo still needs a look', async () => {
    open.value = true;
    api.GET.mockResolvedValueOnce(reports(null) as never);
    expect(
      (await moderate('r1', 'restore', 'abuse', { recapId: 'p1', confirmAbuse: true })).done,
    ).toBe(true);
    expect(api.POST).toHaveBeenCalledTimes(1);
  });
});

describe('where the staff actions live', () => {
  it('are not importable from the member actions file', async () => {
    const social = await import('../social-actions');
    for (const name of ['moderate', 'setUserSuspended', 'decideTagRequest', 'lookupUser']) {
      expect(name in social).toBe(false);
    }
  });
});

describe('venue edits (ADR 0049)', () => {
  const current = { id: 'v1', contactEmail: 'Bookings@VernsHall.ca', status: 'active' };
  const edit = (fields: Record<string, string>) => {
    const data = new FormData();
    data.set('name', "Vern's Hall");
    data.set('venueId', '0190a8f2-1111-7aaa-8bbb-123456789abc');
    for (const [k, v] of Object.entries(fields)) data.set(k, v);
    return data;
  };

  it('treats a change of case in the contact as no change, as the API does', async () => {
    open.value = true;
    api.PATCH.mockClear();
    const res = await updateVendor(
      current,
      {},
      edit({ contactEmail: 'bookings@vernshall.ca', status: 'active' }),
    );
    expect(res.done).toBe(true);
    expect(api.PATCH.mock.calls[0]![1].body).not.toHaveProperty('contactEmail');
  });

  it('asks for the tick before suspending, and says so', async () => {
    open.value = true;
    api.PATCH.mockClear();
    const res = await updateVendor(current, {}, edit({ contactEmail: '', status: 'suspended' }));
    expect(res.fieldErrors?.confirmSuspend).toBe('adminVenues.suspendNeedsConfirm');
    expect(api.PATCH).not.toHaveBeenCalled();
  });
});
