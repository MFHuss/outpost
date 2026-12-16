import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
const { foundOrThrow, listOrLeave } = await import('./found-or-throw');

const failed = (status: number, code?: string) => ({
  error: code ? { code } : undefined,
  response: new Response(null, { status }),
});

describe('foundOrThrow (G008)', () => {
  it('returns the data when the API answers', () => {
    expect(foundOrThrow({ data: { id: 'e1' }, response: new Response() }, 'x')).toEqual({
      id: 'e1',
    });
  });

  it('is null for a real not found', () => {
    expect(foundOrThrow(failed(404, 'event_not_found'), 'x')).toBeNull();
  });

  it('keeps blocked, suspended and signed-out answers looking like not found', () => {
    expect(foundOrThrow(failed(401, 'unauthenticated'), 'x')).toBeNull();
    expect(foundOrThrow(failed(403, 'account_suspended'), 'x')).toBeNull();
    expect(foundOrThrow(failed(429, 'invalid_token'), 'x')).toBeNull();
  });

  it('throws on a failure on our side, so the page never says "not found"', () => {
    expect(() => foundOrThrow(failed(500, 'internal'), 'x')).toThrow();
    expect(() => foundOrThrow(failed(503), 'x')).toThrow();
    expect(() => foundOrThrow(failed(429, 'too_many_requests'), 'x')).toThrow();
  });
});

describe('listOrLeave (G008)', () => {
  const back = '/plans?tab=going';
  // Like Next's redirect, it stops the page: the throw carries where it went.
  const leave = (answer: Parameters<typeof listOrLeave>[0]) => {
    try {
      listOrLeave(answer, 'x', back);
    } catch (e) {
      return (e as Error).message;
    }
    return 'stayed';
  };

  it('keeps an empty list empty', () => {
    expect(listOrLeave({ data: [], response: new Response() }, 'x', back)).toEqual([]);
  });

  it('sends a refused session to sign in, and back', () => {
    const to = `redirect:/auth/sign-in?next=${encodeURIComponent(back)}`;
    expect(leave(failed(401, 'unauthenticated'))).toBe(to);
    expect(leave(failed(429, 'invalid_token'))).toBe(to);
  });

  it('sends someone partway through sign-up to finish it', () => {
    expect(leave(failed(403, 'onboarding_required'))).toBe('redirect:/onboarding');
  });

  it('sends a suspended account to its page', () => {
    expect(leave(failed(403, 'account_suspended'))).toBe('redirect:/suspended');
  });

  it('shows the error page only for a failure on our side', () => {
    expect(leave(failed(500, 'internal'))).toMatch(/^Could not load/);
    expect(leave(failed(429, 'too_many_requests'))).toMatch(/^Could not load/);
  });
});
