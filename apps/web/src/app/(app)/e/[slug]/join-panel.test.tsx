// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../actions', () => ({ joinEvent: vi.fn(), leaveEvent: vi.fn() }));

const { JoinPanel } = await import('./join-panel');

afterEach(cleanup);

const props = {
  eventId: 'e1',
  slug: 'thursday-pickleball',
  mode: 'open' as const,
  full: false,
  calendarHref: '/e/thursday-pickleball/calendar.ics',
};

describe('JoinPanel', () => {
  it('moves focus to "You\'re in" once the join lands', () => {
    const { rerender } = render(<JoinPanel {...props} status="none" />);
    rerender(<JoinPanel {...props} status="going" />);
    expect(document.activeElement?.textContent).toContain("You're in");
  });

  it('leaves focus alone on a page that opens already going', () => {
    render(<JoinPanel {...props} status="going" />);
    expect(document.activeElement).toBe(document.body);
  });
});
