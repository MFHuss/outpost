// @vitest-environment jsdom
// D010: the host's cancel sheet reads the refunds when it opens, waits for them, and never lets
// a paid event be cancelled with no money line.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cancelEvent = vi.hoisted(() => vi.fn());
const getCancelImpact = vi.hoisted(() => vi.fn());
vi.mock('../../actions', () => ({
  cancelEvent,
  setChatLink: vi.fn(),
  rotateInviteLink: vi.fn(),
  setSeriesPaused: vi.fn(),
}));
vi.mock('../../../pay-actions', () => ({ getCancelImpact }));

const { CancelEvent } = await import('./controls');

beforeEach(() => {
  getCancelImpact.mockReset();
  cancelEvent.mockReset();
});
afterEach(cleanup);

const props = { eventId: 'e1', slug: 'futsal', title: 'Futsal at Genesis', going: 12 };
const open = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /cancel this event/i }));
  });
};
const confirmButton = () => screen.getByRole('button', { name: /^cancel event$/i });

describe('CancelEvent on a paid event', () => {
  it('reads the refunds each time the sheet opens, not when the page loaded', async () => {
    getCancelImpact.mockResolvedValueOnce({
      impact: { refunded: 12, refundCents: 19_800, released: 0 },
    });
    render(<CancelEvent {...props} isDraft={false} paidImpact />);
    expect(getCancelImpact).not.toHaveBeenCalled();
    await open();
    expect(getCancelImpact).toHaveBeenCalledWith('e1');
    expect(screen.getByText(/12 people, \$198\.00 in all/)).toBeTruthy();
    expect(confirmButton().hasAttribute('disabled')).toBe(false);
    // The figures it showed go with the cancel.
    const form = confirmButton().closest('form')!;
    expect(new FormData(form).get('expectedRefunded')).toBe('12');
    expect(new FormData(form).get('expectedRefundCents')).toBe('19800');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /keep it/i }));
    });
    getCancelImpact.mockResolvedValueOnce({
      impact: { refunded: 20, refundCents: 33_000, released: 0 },
    });
    await open();
    expect(getCancelImpact).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/20 people, \$330\.00 in all/)).toBeTruthy();
  });

  it('keeps Confirm off when the refunds could not be read, and offers a retry', async () => {
    getCancelImpact.mockResolvedValueOnce({ error: 'errors.generic' });
    render(<CancelEvent {...props} isDraft={false} paidImpact eventStatus="open" />);
    await open();
    expect(confirmButton().hasAttribute('disabled')).toBe(true);
    getCancelImpact.mockResolvedValueOnce({
      impact: { refunded: 0, refundCents: 0, released: 4 },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    });
    expect(screen.getByText(/nobody has been charged yet/i)).toBeTruthy();
    expect(confirmButton().hasAttribute('disabled')).toBe(false);
  });

  it('a free event reads nothing and can be cancelled', async () => {
    render(<CancelEvent {...props} isDraft={false} />);
    await open();
    expect(getCancelImpact).not.toHaveBeenCalled();
    expect(confirmButton().hasAttribute('disabled')).toBe(false);
  });
});
