// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const sendReport = vi.fn(async () => ({ done: true }));
vi.mock('@/app/(app)/social-actions', () => ({ sendReport: () => sendReport() }));

const { ReportButton } = await import('./report-button');

afterEach(cleanup);

describe('ReportButton', () => {
  it('says why nothing was sent when no reason is picked', async () => {
    render(<ReportButton targetType="event" targetId="e1" label="Report this event" />);
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Report this event' })),
    );
    expect(document.activeElement?.textContent).toBe('Report');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send report' })));
    expect(sendReport).not.toHaveBeenCalled();
    expect(screen.getByText(/Pick what is wrong/)).toBeTruthy();
  });
});
