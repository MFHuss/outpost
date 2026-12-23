// @vitest-environment jsdom
// Declining is final (the person can't ask again), so it asks first; approving doesn't.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const decideRequest = vi.hoisted(() => vi.fn());
vi.mock('../../actions', () => ({ decideRequest }));
vi.mock('../../../pay-actions', () => ({ getCancelImpact: vi.fn() }));

const { RequestActions } = await import('./controls');

beforeEach(() => decideRequest.mockReset().mockResolvedValue({}));
afterEach(cleanup);

const ids = { eventId: 'e1', slug: 'futsal', participationId: 'p1' };
const press = (el: HTMLElement) => act(async () => void fireEvent.click(el));
const decline = () => screen.getByRole('button', { name: /^decline/i });

it('asks before declining, and declines only on the second press', async () => {
  render(<RequestActions {...ids} name="Priya" />);
  await press(decline());
  expect(decideRequest).not.toHaveBeenCalled();
  const question = screen.getByRole('group', { name: /Priya/ });
  await press(within(question).getByRole('button', { name: /cancel/i }));
  expect(decideRequest).not.toHaveBeenCalled();

  await press(decline());
  await press(decline());
  expect(decideRequest.mock.calls).toEqual([[ids, false]]);
});

it('says so when the decline did not work', async () => {
  decideRequest.mockResolvedValue({ error: 'errors.generic' });
  render(<RequestActions {...ids} name="Priya" />);
  await press(decline());
  await press(decline());
  expect(screen.getByRole('alert')).toBeTruthy();
});
