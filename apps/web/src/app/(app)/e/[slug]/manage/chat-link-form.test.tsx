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

const save = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
  });
};

describe('ChatLinkForm', () => {
  it('shows the link the server stored after saving, not what was typed', async () => {
    // The server drops WhatsApp's query string.
    setChatLink.mockResolvedValue({
      done: true,
      chatLink: 'https://chat.whatsapp.com/AbC123',
      chatLinkSetBy: null,
    });
    render(<ChatLinkForm eventId="e1" slug="s" current={null} setBy={null} />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://chat.whatsapp.com/AbC123?mode=ac_t' } });
    await save();
    expect(input.value).toBe('https://chat.whatsapp.com/AbC123');
  });

  it('says who set the stored link, as part of the field description', () => {
    render(
      <ChatLinkForm
        eventId="e1"
        slug="s"
        current="https://chat.whatsapp.com/AbC123"
        setBy={{ displayName: 'Priya Sandhu' }}
      />,
    );
    expect(screen.getByRole('textbox').getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText(/Priya Sandhu/)).toBeTruthy();
  });

  it('shows the setter the server returns after a save', async () => {
    setChatLink.mockResolvedValue({
      done: true,
      chatLink: 'https://discord.gg/bowness',
      chatLinkSetBy: { displayName: 'Marco Reyes' },
    });
    render(
      <ChatLinkForm
        eventId="e1"
        slug="s"
        current="https://chat.whatsapp.com/AbC123"
        setBy={{ displayName: 'Priya Sandhu' }}
      />,
    );
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'https://discord.gg/bowness' },
    });
    await save();
    expect(screen.queryByText(/Priya Sandhu/)).toBeNull();
    expect(screen.getByText(/Marco Reyes/)).toBeTruthy();
  });

  it('says nothing about a setter once the link is removed, or when none is recorded', async () => {
    setChatLink.mockResolvedValue({ done: true, chatLink: null, chatLinkSetBy: null });
    const { rerender } = render(
      <ChatLinkForm
        eventId="e1"
        slug="s"
        current="https://chat.whatsapp.com/AbC123"
        setBy={{ displayName: 'Priya Sandhu' }}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /remove/i }));
    });
    expect(screen.queryByText(/Added by/)).toBeNull();
    rerender(
      <ChatLinkForm
        eventId="e1"
        slug="s"
        current="https://chat.whatsapp.com/AbC123"
        setBy={null}
      />,
    );
    expect(screen.queryByText(/Added by/)).toBeNull();
  });
});
