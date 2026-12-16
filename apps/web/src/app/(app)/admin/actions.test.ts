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
}));
vi.mock('@/lib/api', () => ({
  serverApi: async () => api,
  errorKey: () => 'errors.generic',
}));

const { moderate, setUserSuspended, decideTagRequest, lookupUser } = await import('./actions');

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

describe('where the staff actions live', () => {
  it('are not importable from the member actions file', async () => {
    const social = await import('../social-actions');
    for (const name of ['moderate', 'setUserSuspended', 'decideTagRequest', 'lookupUser']) {
      expect(name in social).toBe(false);
    }
  });
});
