import { beforeEach, describe, expect, it, vi } from 'vitest';

const del = vi.fn();
const post = vi.fn();
vi.mock('@/lib/api', () => ({
  serverApi: async () => ({ DELETE: del, POST: post }),
  errorKey: () => 'errors.generic',
}));
vi.mock('@/lib/end-session', () => ({ endSession: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
const nextPath = vi.hoisted(() => ({ leaveIfSignedOut: vi.fn(), goAndComeBack: vi.fn() }));
vi.mock('@/lib/next-path', () => nextPath);

const { clearOpenToPlans, deleteCrew, deletePrivateInterests, followCommunity } =
  await import('./social-actions');
const { finishSetupThenReturn } = await import('./finish-setup');

beforeEach(() => {
  del.mockReset();
  post.mockReset();
  nextPath.leaveIfSignedOut.mockReset();
  nextPath.goAndComeBack.mockReset();
});

describe('someone partway through sign-up (G007)', () => {
  it('is sent to finish setting up and back to the form they opened', async () => {
    await finishSetupThenReturn({ to: '/c/new' });
    expect(nextPath.goAndComeBack).toHaveBeenCalledWith('/onboarding', '/c/new');
  });

  it('keeps the community chosen for a new event', async () => {
    await finishSetupThenReturn({ to: '/create', community: 'c_123' });
    expect(nextPath.goAndComeBack).toHaveBeenCalledWith('/onboarding', '/create?community=c_123');
  });

  it('only ever comes back to one of the two forms', async () => {
    await finishSetupThenReturn({ to: 'https://example.com', community: '/../x' } as never);
    expect(nextPath.goAndComeBack).toHaveBeenCalledWith('/onboarding', '/create');
  });

  it('following from privacy settings comes back to the settings', async () => {
    const error = { code: 'unauthenticated' };
    post.mockResolvedValue({ error, response: { ok: false, status: 401 } });
    await followCommunity('calgary-climbers', true, 'settings');
    expect(nextPath.leaveIfSignedOut).toHaveBeenCalledWith(401, error, '/you/settings');
  });

  it('following a community hands the refusal to leaveIfSignedOut with the way back', async () => {
    const error = { code: 'onboarding_required' };
    post.mockResolvedValue({ error, response: { ok: false, status: 403 } });
    await followCommunity('calgary-climbers', false);
    expect(nextPath.leaveIfSignedOut).toHaveBeenCalledWith(403, error, '/c/calgary-climbers');
  });
});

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
