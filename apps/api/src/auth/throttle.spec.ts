import { throttleTracker } from './throttle.js';

describe('throttleTracker (T01)', () => {
  it('counts a signed-in request against the user, wherever it comes from', () => {
    const user = { id: 'u1' } as never;
    expect(throttleTracker({ user, ip: '203.0.113.7' })).toBe('user:u1');
    expect(throttleTracker({ user, ip: '198.51.100.9' })).toBe('user:u1');
  });

  it('counts a signed-out request against the client IP', () => {
    expect(throttleTracker({ ip: '203.0.113.7' })).toBe('ip:203.0.113.7');
  });
});
