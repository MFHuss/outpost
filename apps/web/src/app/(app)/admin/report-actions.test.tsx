// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const moderate = vi.fn(async () => ({ done: true }));
const lookupUser = vi.fn(async () => ({}));
vi.mock('./actions', () => ({
  moderate: (...a: unknown[]) => moderate(...(a as [])),
  lookupUser: () => lookupUser(),
  setUserSuspended: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));

const { ReportActions } = await import('./report-actions');
const { UserLookup } = await import('./user-lookup');

afterEach(() => {
  cleanup();
  moderate.mockClear();
});

const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};

describe('ReportActions', () => {
  it('asks once more before taking content offline', async () => {
    render(<ReportActions reportId="r1" targetType="community" canRestore={false} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Spam listings' } });
    await press('Remove');
    expect(moderate).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: /take this offline/i })).toBeTruthy();
    await press('Yes, go ahead');
    expect(moderate).toHaveBeenCalledWith('r1', 'remove_content', 'Spam listings');
  });

  it('offers only Restore on a report already acted on', async () => {
    render(<ReportActions reportId="r1" targetType="announcement" canRestore restoreOnly />);
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    await press('Restore');
    expect(moderate).toHaveBeenCalledWith('r1', 'restore', 'Restored with no note.');
  });
});

describe('UserLookup', () => {
  it('says what to enter when the search is empty (B124)', async () => {
    render(<UserLookup />);
    await press('Search');
    expect(lookupUser).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter an email or @username/)).toBeTruthy();
  });
});
