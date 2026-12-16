import { ThrottlerStorageService } from '@nestjs/throttler';
import { REFUSED_TOKEN_LIMIT, RefusedTokenLimiter, throttleTracker } from './throttle.js';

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

describe('RefusedTokenLimiter (SOC-APP-25)', () => {
  it('lets 30 refusals a minute through from one address, then asks it to wait', async () => {
    const storage = new ThrottlerStorageService();
    const limiter = new RefusedTokenLimiter(storage);
    try {
      for (let i = 0; i < REFUSED_TOKEN_LIMIT.limit; i++) {
        expect(await limiter.refused({ ip: '203.0.113.7' })).toBeNull();
      }
      const wait = await limiter.refused({ ip: '203.0.113.7' });
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(60);
      // Another address keeps its own count.
      expect(await limiter.refused({ ip: '198.51.100.9' })).toBeNull();
    } finally {
      storage.onApplicationShutdown();
    }
  });
});
