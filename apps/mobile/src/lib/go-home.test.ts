import { expect, it, vi } from 'vitest';
import { goHome } from './go-home';

const router = vi.hoisted(() => ({ dismissTo: vi.fn(), navigate: vi.fn(), push: vi.fn() }));
vi.mock('expo-router', () => ({ router }));

it('goes back to the Home already open instead of stacking a second one', () => {
  goHome();
  expect(router.dismissTo).toHaveBeenCalledWith('/');
  expect(router.navigate).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
});
