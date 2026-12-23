// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const setAttendanceVisibility = vi.fn();
const sendInvites = vi.fn();
vi.mock('../../social-actions', () => ({
  savePerson: vi.fn(),
  sendFeedback: vi.fn(),
  sendInvites: (...args: unknown[]) => sendInvites(...args),
  setAttendanceVisibility: (...args: unknown[]) => setAttendanceVisibility(...args),
}));

const { GoQuietly, InviteFriends } = await import('./social');

afterEach(() => {
  cleanup();
  setAttendanceVisibility.mockReset();
  sendInvites.mockReset();
});

const press = async (name: RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};

describe('InviteFriends', () => {
  const friend = (displayName: string, state: 'can_invite' | 'going') => ({
    person: { displayName, username: displayName.toLowerCase(), avatarUrl: null },
    state,
  });

  it('inviting a whole crew marks the people in it, and nobody else, as invited', async () => {
    sendInvites.mockResolvedValue({ done: true, sent: 1 });
    render(
      <InviteFriends
        eventId="e1"
        friends={[
          friend('Eli', 'can_invite'),
          friend('Noor', 'going'),
          friend('Sam', 'can_invite'),
        ]}
        crews={[{ id: 'c1', name: 'Sunday soccer', usernames: ['eli', 'noor'] }]}
      />,
    );
    await press(/invite friends/i);
    await press(/invite all of sunday soccer/i);

    expect(sendInvites).toHaveBeenCalledWith('e1', { crewId: 'c1' });
    expect(screen.queryByRole('button', { name: 'Eli' })).toBeNull();
    expect(screen.getAllByText('Invited')).toHaveLength(1);
    expect(screen.getByText('Going')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sam' })).toBeTruthy();
  });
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
