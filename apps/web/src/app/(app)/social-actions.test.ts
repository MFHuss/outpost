import { beforeEach, describe, expect, it, vi } from 'vitest';

const del = vi.fn();
vi.mock('@/lib/api', () => ({
  serverApi: async () => ({ DELETE: del }),
  errorKey: () => 'errors.generic',
}));
vi.mock('@/lib/end-session', () => ({ endSession: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

const { clearOpenToPlans, deleteCrew, deletePrivateInterests } = await import('./social-actions');

beforeEach(() => del.mockReset());

describe.each([
  ['deletePrivateInterests', () => deletePrivateInterests(), 'privateInterests.deleted'],
  ['clearOpenToPlans', () => clearOpenToPlans(), undefined],
  ['deleteCrew', () => deleteCrew('crew1'), undefined],
])('%s', (_name, run, message) => {
  it('reports success only when the API removed it', async () => {
    del.mockResolvedValue({ response: { ok: true, status: 204 } });
    expect(await run()).toEqual({ done: true, message });
  });

  it('reports the failure instead of saying it is gone', async () => {
    del.mockResolvedValue({ error: { code: 'x' }, response: { ok: false, status: 500 } });
    expect(await run()).toEqual({ error: 'errors.generic' });
  });
});
