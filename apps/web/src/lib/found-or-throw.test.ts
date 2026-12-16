import { describe, expect, it } from 'vitest';
import { foundOrThrow, listOrThrow } from './found-or-throw';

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

describe('listOrThrow (G008)', () => {
  it('keeps an empty list empty and throws when there is no answer', () => {
    expect(listOrThrow([], 'x')).toEqual([]);
    expect(() => listOrThrow(undefined, 'x')).toThrow();
  });
});
