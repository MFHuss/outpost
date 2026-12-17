// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../actions', () => ({ setEmailPref: vi.fn() }));
const { EmailPrefs } = await import('./email-prefs');

afterEach(cleanup);

const switches = () => screen.queryAllByRole('switch') as HTMLInputElement[];

describe('EmailPrefs (G012)', () => {
  it('shows the saved choices, with unset kinds on', () => {
    render(<EmailPrefs prefs={{ reminders: false }} />);
    expect(switches()).toHaveLength(8);
    expect(switches().filter((s) => !s.checked)).toHaveLength(1);
  });

  it('shows no switches at all when the settings could not be read', () => {
    render(<EmailPrefs prefs={undefined} />);
    expect(switches()).toHaveLength(0);
  });
});
