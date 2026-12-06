import { randomBytes } from 'node:crypto';
import { LocalFieldCipher, UnavailableFieldCipher } from './field-cipher.js';

describe('LocalFieldCipher', () => {
  const cipher = new LocalFieldCipher(randomBytes(32).toString('base64'));

  it('round-trips with the same context', async () => {
    const c = await cipher.encrypt('tag-123', { userId: 'u1' });
    expect(c).not.toContain('tag-123');
    expect(await cipher.decrypt(c, { userId: 'u1' })).toBe('tag-123');
  });

  it("refuses a ciphertext moved to someone else's row", async () => {
    const c = await cipher.encrypt('tag-123', { userId: 'u1' });
    await expect(cipher.decrypt(c, { userId: 'u2' })).rejects.toThrow();
  });

  it('never produces the same ciphertext twice', async () => {
    const [a, b] = await Promise.all([
      cipher.encrypt('x', { userId: 'u1' }),
      cipher.encrypt('x', { userId: 'u1' }),
    ]);
    expect(a).not.toBe(b);
  });
});

describe('UnavailableFieldCipher', () => {
  it('reports the feature as unavailable', async () => {
    await expect(new UnavailableFieldCipher().encrypt()).rejects.toMatchObject({ status: 503 });
  });
});
