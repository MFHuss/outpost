// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionButton } from './action-button';

afterEach(cleanup);

describe('ActionButton with a confirm step', () => {
  const block = vi.fn<(username: string) => Promise<object>>(async () => ({}));
  const view = () =>
    render(
      <ActionButton
        action={block}
        args={['sam']}
        confirm="Block Sam? You won't see each other anywhere on Outpost."
        confirmLabel="Block"
        cancelLabel="Cancel"
        aria-label="Block Sam"
      >
        Block
      </ActionButton>,
    );

  it('names the button for its row', () => {
    view();
    expect(screen.getByRole('button', { name: 'Block Sam' })).toBeTruthy();
  });

  it('moves focus to the question, then back to the button on Cancel', async () => {
    view();
    const trigger = screen.getByRole('button', { name: 'Block Sam' });
    trigger.focus();
    await act(async () => fireEvent.click(trigger));
    const question = screen.getByRole('group', { name: /Block Sam\?/ });
    expect(document.activeElement).toBe(question);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Block Sam' }));
    expect(block).not.toHaveBeenCalled();
  });

  it('shows the result instead of the button once it worked, and keeps the button after an error', async () => {
    const run = vi.fn<(username: string) => Promise<object>>(async () => ({ done: true }));
    render(
      <ActionButton action={run} args={['sam']} doneText="You've blocked Sam.">
        Block
      </ActionButton>,
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Block' })));
    expect(screen.getByRole('status').textContent).toBe("You've blocked Sam.");
    expect(screen.queryByRole('button', { name: 'Block' })).toBeNull();

    cleanup();
    const failing = vi.fn(async () => ({ error: 'errors.generic' }));
    render(
      <ActionButton action={failing} args={[]} doneText="You've blocked Sam.">
        Block
      </ActionButton>,
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Block' })));
    expect(screen.queryByText("You've blocked Sam.")).toBeNull();
    expect(screen.getByRole('button', { name: 'Block' })).toBeTruthy();
  });
});
