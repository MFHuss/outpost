import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('@/lib/api', () => ({
  serverApi: async () => ({ POST: post }),
  errorKey: () => 'errors.generic',
}));
vi.mock('@/lib/env', () => ({ env: () => ({ APP_URL: 'https://outpost.example' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
// Like Next's redirect, it ends the action.
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`redirect ${to}`);
  }),
);
vi.mock('next/navigation', () => ({ redirect }));
const setCookie = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({ cookies: async () => ({ set: setCookie }) }));

const { joinEvent } = await import('./actions');

const invited = { eventId: 'e1', slug: 'thursday-pickleball', invite: 'tok3n' };
const join = () => joinEvent(invited, {}, new FormData());

beforeEach(() => {
  post.mockReset();
  redirect.mockClear();
  setCookie.mockReset();
});

describe('joinEvent when the person has to sign in or finish setting up', () => {
  it('sends a refused session to sign in, back to the event with its invite, for minutes', async () => {
    post.mockResolvedValue({ error: { code: 'unauthorized' }, response: { status: 401 } });
    await expect(join()).rejects.toThrow('redirect /auth/sign-in');
    expect(setCookie).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '__Host-op_next',
        value: '/e/thursday-pickleball?invite=tok3n',
        httpOnly: true,
        maxAge: 10 * 60,
      }),
    );
  });

  it('sends someone partway through onboarding to finish it, then back', async () => {
    post.mockResolvedValue({ error: { code: 'onboarding_required' }, response: { status: 403 } });
    await expect(join()).rejects.toThrow('redirect /onboarding');
    // Signed in already: onboarding may take a while.
    expect(setCookie).toHaveBeenCalledWith(
      expect.objectContaining({ value: '/e/thursday-pickleball?invite=tok3n', maxAge: 60 * 60 }),
    );
  });

  it('shows any other refusal in the form and goes nowhere', async () => {
    post.mockResolvedValue({ error: { code: 'event_full' }, response: { status: 409 } });
    expect(await join()).toEqual({ error: 'errors.generic' });
    expect(redirect).not.toHaveBeenCalled();
  });

  it('joins', async () => {
    post.mockResolvedValue({ data: { status: 'going' }, response: { status: 201 } });
    expect(await join()).toEqual({ done: true });
    expect(post.mock.calls[0]![1].body).toMatchObject({ invite: 'tok3n' });
  });
});
