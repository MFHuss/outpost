// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const setChatLink = vi.hoisted(() => vi.fn());
vi.mock('../../actions', () => ({
  setChatLink,
  rotateInviteLink: vi.fn(),
  setSeriesPaused: vi.fn(),
}));

const { ChatLinkForm } = await import('./controls');

afterEach(cleanup);

describe('ChatLinkForm', () => {
  it('shows the link the server stored after saving, not what was typed', async () => {
    // The server drops WhatsApp's query string.
    setChatLink.mockResolvedValue({
      done: true,
      chatLink: 'https://chat.whatsapp.com/AbC123',
    });
    render(<ChatLinkForm eventId="e1" slug="s" current={null} />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://chat.whatsapp.com/AbC123?mode=ac_t' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /save/i }));
    });
    expect(input.value).toBe('https://chat.whatsapp.com/AbC123');
  });
});
