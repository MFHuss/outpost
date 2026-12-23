import { expect, it, vi } from 'vitest';

// Like React Native's own: the last handler added is asked first, and `true` stops there.
const handlers: (() => boolean)[] = [];
vi.mock('react-native', () => ({
  BackHandler: {
    addEventListener: (_: string, handler: () => boolean) => {
      handlers.push(handler);
      return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
    },
  },
}));

const { holdBack } = await import('./hold-back');

const pressBack = () => [...handlers].reverse().some((h) => h());

it('keeps the screen open while something runs, then lets Back work again', () => {
  const closeScreen = vi.fn(() => true);
  handlers.push(closeScreen);
  const release = holdBack();
  expect(pressBack()).toBe(true);
  expect(closeScreen).not.toHaveBeenCalled();
  release();
  pressBack();
  expect(closeScreen).toHaveBeenCalledTimes(1);
});
