// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EventFormState } from './actions';
import { EventForm, type EventFormInitial } from './event-form';

afterEach(cleanup);

const initial: EventFormInitial = {
  title: '',
  description: '',
  tagIds: [],
  date: '2027-01-14',
  time: '19:00',
  durationMinutes: 120,
  repeat: 'weekly',
  venue: null,
  privateMode: false,
  privateAddress: '',
  area: null,
  minSpots: 4,
  maxSpots: 8,
  visibility: 'invite_link',
  locationReveal: 'public',
  cover: null,
  communityId: '',
  guestsCanInvite: false,
  price: '15',
  refundPolicy: 'none',
  goNoGoHoursBefore: 24,
};

describe('EventForm after a refused publish', () => {
  it('keeps the typed values, shows the repeat error and focuses it', async () => {
    const sent: FormData[] = [];
    const refuse = async (_s: EventFormState, f: FormData): Promise<EventFormState> => {
      sent.push(f);
      return { fieldErrors: { repeat: 'errors.event.paidNoRepeat' } };
    };
    render(
      <EventForm
        mode="create"
        tags={[]}
        communities={[]}
        initial={initial}
        action={refuse}
        publishAction={refuse}
        payments={{ serviceFeeBps: 800, payoutsReady: true, locked: false }}
      />,
    );
    const title = screen.getByRole('textbox', { name: /title/i }) as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Thursday pickleball' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    });

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(
      screen.getByText("Paid events can't repeat yet. Make one event at a time."),
    ).toBeTruthy();
    expect(title.value).toBe('Thursday pickleball');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: /every week/i }));

    // Resubmitting sends the values on screen, not the ones the form mounted with.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    });
    const second = sent[1]!;
    expect(second.get('title')).toBe('Thursday pickleball');
    expect(second.get('price')).toBe('15');
    expect(second.get('visibility')).toBe('invite_link');
  });

  it('shows an error carried in the address at the top and focuses it', () => {
    const noop = async (s: EventFormState) => s;
    render(
      <EventForm
        mode="create"
        tags={[]}
        communities={[]}
        initial={initial}
        action={noop}
        publishAction={noop}
        initialError="errors.generic"
      />,
    );
    const alert = screen.getByRole('alert');
    expect(document.activeElement).toBe(alert);
    // Before the first field, not under the buttons.
    const title = screen.getByRole('textbox', { name: /title/i });
    expect(alert.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('EventForm for a host without payouts (D007)', () => {
  it('opens payout setup without leaving the form, so nothing typed is lost', () => {
    const noop = async (s: EventFormState) => s;
    render(
      <EventForm
        mode="create"
        tags={[]}
        communities={[]}
        initial={initial}
        action={noop}
        publishAction={noop}
        payments={{ serviceFeeBps: 800, payoutsReady: false, locked: false }}
      />,
    );
    const link = screen.getByRole('link', { name: 'Set up payouts' });
    expect(link.getAttribute('href')).toBe('/you/settings/payouts');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });
});
