// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '@outpost/i18n';

// Each action waits until the test lets it finish, so the new status can arrive
// while it is still running, as it does when the server action revalidates.
let finish = () => {};
const later = () =>
  new Promise<object>((resolve) => {
    finish = () => resolve({});
  });
const joinEvent = vi.fn(later);
const leaveEvent = vi.fn(later);
vi.mock('../actions', () => ({
  joinEvent: () => joinEvent(),
  leaveEvent: () => leaveEvent(),
}));

const { JoinPanel } = await import('./join-panel');

afterEach(cleanup);

const props = {
  eventId: 'e1',
  slug: 'thursday-pickleball',
  mode: 'open' as const,
  full: false,
  calendarHref: '/e/thursday-pickleball/calendar.ics',
};

const press = (name: string) =>
  act(async () => fireEvent.click(screen.getByRole('button', { name })));
const done = () => act(async () => finish());

describe('JoinPanel request note', () => {
  it('keeps what was typed when the request fails', async () => {
    joinEvent.mockImplementationOnce(async () => ({ error: 'errors.generic' }));
    render(<JoinPanel {...props} mode="approval" status="none" />);
    const note = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: 'I run the Bow River group' } });
    await press(t('event.sendRequest'));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(note.value).toBe('I run the Bow River group');
  });
});

describe('JoinPanel focus', () => {
  it('moves focus to "You\'re in" once the person\'s own join lands', async () => {
    const { rerender } = render(<JoinPanel {...props} status="none" />);
    await press(t('event.commit'));
    expect(joinEvent).toHaveBeenCalled();
    rerender(<JoinPanel {...props} status="going" />);
    await done();
    expect(document.activeElement?.textContent).toContain("You're in");
  });

  it('leaves focus alone when a background refresh changes the status', () => {
    const { rerender } = render(<JoinPanel {...props} status="none" />);
    rerender(<JoinPanel {...props} status="going" />);
    expect(document.activeElement).toBe(document.body);
  });

  it('stops waiting once a join finishes without changing the status', async () => {
    const { rerender } = render(<JoinPanel {...props} status="none" />);
    await press(t('event.commit'));
    await done();
    // Later, a background refresh: not the person's doing.
    rerender(<JoinPanel {...props} status="going" />);
    expect(document.activeElement).toBe(document.body);
  });

  it('puts focus on the join button after giving up the spot', async () => {
    const { rerender } = render(<JoinPanel {...props} status="going" />);
    await press(t('event.leave'));
    await press(t('event.leaveYes'));
    expect(leaveEvent).toHaveBeenCalled();
    rerender(<JoinPanel {...props} status="none" />);
    await done();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t('event.commit') }));
  });
});
