// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EventFormState } from './actions';
import { EventForm, type EventFormValues } from './event-form';
import { hostWeek } from './plan-form';

afterEach(cleanup);

const NOW = new Date('2027-05-12T10:00:00-06:00');

const initial: EventFormValues = {
  title: '',
  description: '',
  hostNote: '',
  arrivalNote: '',
  dayPlan: '',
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

// Wednesday, May 12, 2027.
const host = { week: hostWeek({ yours: [], events: [] }, NOW), hostName: 'Sam Okafor' };
const noop = async (s: EventFormState) => s;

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
        {...host}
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

  it('keeps every value and says so when the action itself cannot be reached', async () => {
    const offline = async (): Promise<EventFormState> => {
      throw new TypeError('Failed to fetch');
    };
    render(
      <EventForm
        mode="create"
        tags={[]}
        communities={[]}
        initial={initial}
        {...host}
        action={offline}
      />,
    );
    const arrival = screen.getByRole('textbox', { name: /when people arrive/i });
    fireEvent.change(arrival, { target: { value: 'Look for the orange toque.' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    });
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect((arrival as HTMLTextAreaElement).value).toBe('Look for the orange toque.');
  });

  it('shows an error carried in the address at the top and focuses it', () => {
    render(
      <EventForm
        mode="create"
        tags={[]}
        communities={[]}
        initial={initial}
        {...host}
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

describe('EventForm, what it says as the host types', () => {
  it('clears the error of a field once it changes, and says nothing twice', async () => {
    const refuse = async (): Promise<EventFormState> => ({
      fieldErrors: { title: 'errors.event.titleShort', venueId: 'errors.event.venueRequired' },
    });
    render(
      <EventForm
        mode="create"
        tags={[]}
        communities={[]}
        initial={{ ...initial, repeat: 'none' }}
        {...host}
        action={refuse}
      />,
    );
    const save = () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
      });
    await save();
    const alert = screen.getByRole('alert');
    const title = screen.getByRole('textbox', { name: 'Title' });
    const place = screen.getByRole('combobox', { name: 'Place' });
    expect(document.activeElement).toBe(title);
    act(() => place.focus());
    fireEvent.change(title, { target: { value: 'Sk' } });
    expect(title.getAttribute('aria-invalid')).toBeNull();
    // The other error stays, the alert is the same one, and focus is where it was.
    expect(place.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert')).toBe(alert);
    expect(document.activeElement).toBe(place);
    // Typing the refused value again does not bring the error back before a submit.
    fireEvent.change(title, { target: { value: '' } });
    expect(title.getAttribute('aria-invalid')).toBeNull();
    await save();
    expect(title.getAttribute('aria-invalid')).toBe('true');
  });

  it('says what the minimum means for a free event, and for a paid one', () => {
    render(
      <EventForm
        mode="create"
        tags={[]}
        communities={[]}
        initial={{ ...initial, repeat: 'none', price: '' }}
        {...host}
        action={noop}
        payments={{ serviceFeeBps: 800, payoutsReady: true, locked: false }}
      />,
    );
    const free = /Free events go ahead/;
    const paid = /A paid event only happens if/;
    const price = screen.getByRole('textbox', { name: /price per person/i });
    expect(screen.getByText(free)).toBeTruthy();
    fireEvent.change(price, { target: { value: '15' } });
    expect(screen.getByText(paid)).toBeTruthy();
    expect(screen.queryByText(free)).toBeNull();
    fireEvent.change(price, { target: { value: '' } });
    expect(screen.getByText(free)).toBeTruthy();
    expect(screen.queryByText(paid)).toBeNull();
  });
});

describe('EventForm for a host without payouts (D007)', () => {
  it('opens payout setup without leaving the form, so nothing typed is lost', () => {
    render(
      <EventForm
        mode="create"
        tags={[]}
        communities={[]}
        initial={initial}
        {...host}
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

describe('EventForm, the three texts and the day', () => {
  const home: EventFormValues = {
    ...initial,
    repeat: 'none',
    price: '',
    privateMode: true,
    privateAddress: '12 Example Lane NE',
    area: { id: 'area', name: 'Bridgeland', address: '', lat: 51.05, lng: -114.04 },
    locationReveal: 'after_approval',
    hostNote: 'Bring slippers.',
    arrivalNote: 'Buzz 204 and come up.',
    dayPlan: '7:00 p.m. Tea.\n7:30 p.m. Games.',
  };
  const warning = /keep your address out of them/;

  it('sends back what was saved, and shows the error of each text', async () => {
    const sent: FormData[] = [];
    const refuse = async (_s: EventFormState, f: FormData): Promise<EventFormState> => {
      sent.push(f);
      return {
        fieldErrors: {
          hostNote: 'errors.event.noLinks',
          arrivalNote: 'errors.event.arrivalNoteLong',
          dayPlan: 'errors.event.dayPlanLong',
        },
      };
    };
    render(
      <EventForm mode="edit" tags={[]} communities={[]} initial={home} {...host} action={refuse} />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    });
    expect(sent[0]!.get('hostNote')).toBe(home.hostNote);
    expect(sent[0]!.get('arrivalNote')).toBe(home.arrivalNote);
    // A form sends a textarea's line breaks as \r\n.
    expect(String(sent[0]!.get('dayPlan')).replace(/\r\n/g, '\n')).toBe(home.dayPlan);
    const invalid = screen
      .getAllByRole('textbox')
      .filter((el) => el.getAttribute('aria-invalid') === 'true');
    expect(invalid).toHaveLength(3);
    expect(document.activeElement).toBe(invalid[0]);
  });

  it('warns to keep the address out of the public texts, only for a private place', () => {
    render(
      <EventForm mode="create" tags={[]} communities={[]} initial={home} {...host} action={noop} />,
    );
    expect(screen.getAllByText(warning)).toHaveLength(2);
    fireEvent.click(screen.getByRole('switch', { name: /private address/i }));
    expect(screen.queryByText(warning)).toBeNull();
  });

  it('asks the host to check the arrival note when the place changes, and keeps it', () => {
    render(
      <EventForm mode="edit" tags={[]} communities={[]} initial={home} {...host} action={noop} />,
    );
    const toArrival = { name: 'Go to the arrival note' };
    expect(screen.queryByRole('button', toArrival)).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Street address' }), {
      target: { value: '9 Another Street NE' },
    });
    fireEvent.click(screen.getByRole('button', toArrival));
    const arrival = screen.getByRole('textbox', { name: /when people arrive/i });
    expect(document.activeElement).toBe(arrival);
    expect((arrival as HTMLTextAreaElement).value).toBe(home.arrivalNote);
  });

  it('chooses a day from the week, or another one from the date field', async () => {
    const sent: FormData[] = [];
    const keep = async (s: EventFormState, f: FormData) => {
      sent.push(f);
      return s;
    };
    render(
      <EventForm
        mode="create"
        tags={[]}
        communities={[]}
        initial={{ ...initial, date: '' }}
        {...host}
        action={keep}
      />,
    );
    const saturday = screen.getByRole('button', { name: 'Saturday, May 15' });
    fireEvent.click(saturday);
    expect(saturday.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Saturday is clear for you.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Pick a later date' }));
    const date = screen.getByLabelText('Date') as HTMLInputElement;
    expect(document.activeElement).toBe(date);
    expect(date.value).toBe('2027-05-15');
    fireEvent.change(date, { target: { value: '2027-06-19' } });
    expect(saturday.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText(/is clear for you/)).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    });
    expect(sent[0]!.get('date')).toBe('2027-06-19');
    expect(sent[0]!.get('time')).toBe('19:00');
  });
});
