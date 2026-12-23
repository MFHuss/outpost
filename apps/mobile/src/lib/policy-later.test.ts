import { beforeEach, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ on: true, cleared: [] as (() => void)[] }));
vi.mock('./session', () => ({
  hasSession: () => session.on,
  onSessionCleared: (f: () => void) => session.cleared.push(f),
}));

const { arePutOff, putOffPolicies } = await import('./policy-later');

const endSession = () => {
  session.on = false;
  session.cleared.forEach((f) => f());
};

beforeEach(() => {
  endSession();
  session.on = true;
});

it('covers the versions it was said to, and no newer one', () => {
  putOffPolicies('terms:a');
  expect(arePutOff('terms:a')).toBe(true);
  expect(arePutOff('terms:b')).toBe(false);
});

it('is not undone by closing the question once everything is answered', () => {
  putOffPolicies('terms:a');
  putOffPolicies('');
  expect(arePutOff('terms:a')).toBe(true);
});

it('does not carry over to the next person, even when signing out closes the question', () => {
  putOffPolicies('terms:a');
  endSession();
  putOffPolicies('terms:a');
  expect(arePutOff('terms:a')).toBe(false);
});
