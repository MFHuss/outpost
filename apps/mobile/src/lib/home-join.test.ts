import { describe, expect, it, vi } from 'vitest';
import { joinFromHome } from './home-join';

const now = () => new Date('2027-05-12T15:00:00Z');
const frisbee = {
  startsAt: '2027-05-15T00:00:00Z',
  status: 'open',
  visibility: 'open',
  price: null as unknown,
  spots: { open: 8 },
  viewer: { role: 'none', participationStatus: null as string | null },
};
const read = (over: Partial<typeof frisbee> = {}) => vi.fn(async () => ({ ...frisbee, ...over }));
const join = () => vi.fn(async () => ({ status: 'going' }));
const answers = (status: number) => () => Promise.reject(Object.assign(new Error(), { status }));

describe('I’m in too', () => {
  it('joins a plan that is still free, open and has room', async () => {
    const joined = join();
    expect(await joinFromHome(read(), joined, now)).toBe('going');
    expect(joined).toHaveBeenCalledTimes(1);
  });

  it('never joins a plan that changed since Home loaded', async () => {
    for (const over of [
      { price: { allInCents: 3300 } },
      { visibility: 'approval' },
      { spots: { open: 0 } },
      { startsAt: '2027-05-12T14:00:00Z' },
    ]) {
      const joined = join();
      expect(await joinFromHome(read(over), joined, now)).toBe('refused');
      expect(joined).not.toHaveBeenCalled();
    }
  });

  it('ends well for someone who joined on another device', async () => {
    const joined = join();
    const going = { viewer: { role: 'participant', participationStatus: 'going' } };
    expect(await joinFromHome(read(going), joined, now)).toBe('going');
    expect(joined).not.toHaveBeenCalled();
  });

  it('tells a no from no answer', async () => {
    expect(await joinFromHome(read(), answers(409), now)).toBe('refused');
    expect(await joinFromHome(answers(404), join(), now)).toBe('refused');
    expect(await joinFromHome(read(), async () => ({ status: 'requested' }), now)).toBe('refused');
    await expect(joinFromHome(read(), answers(503), now)).rejects.toThrow();
    await expect(
      joinFromHome(read(), () => Promise.reject(new Error('offline')), now),
    ).rejects.toThrow('offline');
  });
});
