// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '@outpost/i18n';
import { VenuePicker, type PickedVenue } from './venue-picker';

// jsdom has no CSS.escape, which React Aria's popover uses.
vi.stubGlobal('CSS', { escape: (s: string) => s });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function Picker() {
  const [venue, setVenue] = useState<PickedVenue | null>(null);
  return <VenuePicker value={venue} onChange={setVenue} />;
}

/** Types in the field, as a person would: focus first, so the list may open. */
async function search(value: string) {
  const field = screen.getByRole('combobox');
  await act(async () => {
    field.focus();
    fireEvent.change(field, { target: { value } });
  });
}

afterEach(cleanup);

// A failed pick is in e2e/events-free.spec.ts: the list has to really close for it to show.
describe('VenuePicker', () => {
  it.each([
    ['a server error', async () => json([], 500)],
    ['no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('says the search failed on %s, not that nothing matches', async (_, answer) => {
    vi.stubGlobal('fetch', vi.fn(answer));
    render(<Picker />);
    await search('Shouldice');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t('create.venueSearchFailed'));
    expect(screen.queryByText(t('create.venueEmpty'))).toBeNull();
  });

  it('says nothing matches only when the search answered', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json([])));
    render(<Picker />);
    await search('Qwxyz');
    expect(screen.queryByText(t('create.venueEmpty'))).toBeNull();
    expect(await screen.findByText(t('create.venueEmpty'))).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
