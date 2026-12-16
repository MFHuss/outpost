// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const setAttendanceVisibility = vi.fn();
vi.mock('../../social-actions', () => ({
  savePerson: vi.fn(),
  sendFeedback: vi.fn(),
  sendInvites: vi.fn(),
  setAttendanceVisibility: (...args: unknown[]) => setAttendanceVisibility(...args),
}));

const { GoQuietly } = await import('./social');

afterEach(() => {
  cleanup();
  setAttendanceVisibility.mockReset();
});

const toggle = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('switch'));
  });
};

describe('GoQuietly', () => {
  it('puts the switch back and says why when the save fails', async () => {
    setAttendanceVisibility.mockResolvedValue({ error: 'errors.generic' });
    render(<GoQuietly eventId="e1" slug="thursday-pickleball" visibility="friends" />);
    await toggle();
    expect((screen.getByRole('switch') as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong');
  });

  it('goes back to public, not friends, when turned off', async () => {
    setAttendanceVisibility.mockResolvedValue({ done: true });
    const props = { eventId: 'e1', slug: 'thursday-pickleball' };
    const { rerender } = render(<GoQuietly {...props} visibility="public" />);
    await toggle();
    // Saving refreshes the page, which now says 'quiet'.
    rerender(<GoQuietly {...props} visibility="quiet" />);
    await toggle();
    expect(setAttendanceVisibility.mock.calls.map((c) => c[2])).toEqual(['quiet', 'public']);
  });
});
