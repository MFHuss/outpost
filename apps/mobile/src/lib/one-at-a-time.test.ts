import { expect, it, vi } from 'vitest';
import { oneAtATime } from './one-at-a-time';

it('ignores a second tap and stays busy until the answer is in', async () => {
  const gate = oneAtATime();
  let answer = () => {};
  const job = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
  const first = gate.run(job);
  await gate.run(job);
  expect(job).toHaveBeenCalledTimes(1);
  expect(gate.running()).toBe(true);
  answer();
  await first;
  expect(gate.running()).toBe(false);
});

it('can run again after a failure', async () => {
  const gate = oneAtATime();
  await expect(gate.run(() => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
  expect(gate.running()).toBe(false);
  const again = vi.fn(async () => {});
  await gate.run(again);
  expect(again).toHaveBeenCalledTimes(1);
});
