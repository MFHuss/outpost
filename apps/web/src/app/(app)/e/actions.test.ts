import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
const get = vi.fn();
vi.mock('@/lib/api', () => ({
  serverApi: async () => ({ POST: post, GET: get }),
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
vi.mock('next/navigation', () => ({
  redirect,
  unstable_rethrow: (e: Error) => {
    if (e.message.startsWith('redirect ')) throw e;
  },
}));
const setCookie = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({ cookies: async () => ({ set: setCookie }) }));

const { joinEvent, joinFromHome } = await import('./actions');

const invited = { eventId: 'e1', slug: 'thursday-pickleball', invite: 'tok3n' };
const join = () => joinEvent(invited, {}, new FormData());

beforeEach(() => {
  post.mockReset();
  get.mockReset();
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

  it('joins, and goes to the page after joining without the invite in its address', async () => {
    post.mockResolvedValue({ data: { status: 'going' }, response: { status: 201 } });
    await expect(join()).rejects.toThrow(/^redirect \/e\/thursday-pickleball\/in$/);
    expect(post.mock.calls[0]![1].body).toMatchObject({ invite: 'tok3n' });
  });

  it('stays on the event page after asking to join: they are not in yet', async () => {
    post.mockResolvedValue({ data: { status: 'requested' }, response: { status: 201 } });
    expect(await join()).toEqual({ done: true });
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe('joinFromHome, "I\'m in too"', () => {
  const open = {
    startsAt: '2099-05-15T00:00:00Z',
    status: 'open',
    visibility: 'open',
    price: null,
    spots: { open: 3 },
    viewer: { role: 'none', participationStatus: null },
  };
  const tap = (event: object | undefined = open) => {
    get.mockResolvedValue({ data: event, response: { status: event ? 200 : 404 } });
    return joinFromHome({ eventId: 'e1', slug: 'after-work-frisbee' });
  };
  const PLAN = 'redirect /e/after-work-frisbee?join=no#join';
  const JOINED = 'redirect /e/after-work-frisbee/in';

  it('joins and goes to the page after joining', async () => {
    post.mockResolvedValue({ data: { status: 'going' }, response: { status: 201 } });
    await expect(tap()).rejects.toThrow(JOINED);
  });

  it.each([
    ['costs money', { ...open, price: { allInCents: 3300 } }],
    ['asks the host first', { ...open, visibility: 'approval' }],
    ['is full', { ...open, spots: { open: 0 } }],
  ])('never joins a plan that now %s: the person decides on its page', async (_, event) => {
    await expect(tap(event)).rejects.toThrow(PLAN);
    expect(post).not.toHaveBeenCalled();
  });

  it('a second tap, or a plan joined on another device, confirms it', async () => {
    const viewer = { role: 'participant', participationStatus: 'going' };
    await expect(tap({ ...open, viewer })).rejects.toThrow(JOINED);
    expect(post).not.toHaveBeenCalled();
  });

  it('a refusal, a plan that is gone and an answer that never came all end on the plan', async () => {
    post.mockResolvedValue({ error: { code: 'event_full' }, response: { status: 409 } });
    await expect(tap()).rejects.toThrow(PLAN);
    get.mockResolvedValue({ error: {}, response: { status: 404 } });
    await expect(joinFromHome({ eventId: 'e1', slug: 'after-work-frisbee' })).rejects.toThrow(PLAN);
    post.mockRejectedValue(new Error('socket hang up'));
    await expect(tap()).rejects.toThrow(PLAN);
  });

  it('someone partway through signing up finishes that first', async () => {
    post.mockResolvedValue({ error: { code: 'onboarding_required' }, response: { status: 403 } });
    await expect(tap()).rejects.toThrow('redirect /onboarding');
  });
});
