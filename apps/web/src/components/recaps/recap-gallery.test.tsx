// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recap, RecapGallery as Gallery } from '@/lib/recap-state';

vi.mock('@/app/(app)/social-actions', () => ({ sendReport: vi.fn(async () => ({ done: true })) }));

const { RecapGallery, INTRO_SEEN_KEY } = await import('./recap-gallery');

const base: Recap = {
  id: 'r1',
  state: 'visible',
  url: 'http://localhost:9000/outpost-media/recaps/r1.jpg?X-Amz-Signature=x',
  width: 1600,
  height: 1200,
  uploader: null,
  mine: false,
  canRemove: false,
  takeDown: 'now',
  canReport: true,
  audience: null,
  communityFrom: null,
  removedReason: null,
  createdAt: '2026-12-13T04:00:00.000Z',
};

function gallery(items: Recap[], over: Partial<Gallery> = {}): Gallery {
  return {
    open: true,
    items,
    nextCursor: null,
    canAdd: true,
    addClosesAt: '2099-12-27T04:00:00.000Z',
    remaining: 10,
    communityAudienceAllowed: false,
    communityName: null,
    viewerIsQuiet: false,
    ...over,
  };
}

const show = (g: Gallery) =>
  render(<RecapGallery eventId="e1" eventTitle="Ramsay crag day" initial={g} />);

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  // jsdom has no CSS.escape; React Aria's modal reads a meta tag with it.
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('RecapGallery states', () => {
  it('gives the last day to add photos in Calgary time, UTC-6 all year (ADR 0035)', () => {
    // Half past midnight on the 27th in Calgary; old time zone data says the 26th.
    show(gallery([], { addClosesAt: '2099-12-27T06:30:00.000Z' }));
    expect(screen.getByText(/December 27/)).toBeTruthy();
  });

  it('says there are no photos yet, and still offers the consent check', () => {
    show(gallery([]));
    expect(screen.getByText(/No photos yet/)).toBeTruthy();
    expect(screen.getByText(/You may not see every photo/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask us to check' })).toBeTruthy();
  });

  it('shows each of the uploader’s own states, only to them', () => {
    show(
      gallery([
        {
          ...base,
          id: 'a',
          mine: true,
          canRemove: true,
          takeDown: null,
          state: 'checking',
          url: null,
        },
        {
          ...base,
          id: 'b',
          mine: true,
          canRemove: true,
          takeDown: null,
          state: 'rejected',
          url: null,
        },
        { ...base, id: 'c', mine: true, canRemove: true, takeDown: null, state: 'held', url: null },
        {
          ...base,
          id: 'd',
          mine: true,
          canRemove: false,
          takeDown: null,
          state: 'removed',
          removedReason: 'person_in_photo',
          url: null,
        },
      ]),
    );
    expect(screen.getByText(/Checking this photo. Only you can see this./)).toBeTruthy();
    expect(screen.getByText(/didn't pass our photo check/)).toBeTruthy();
    expect(screen.getByText('Hidden while we review it.')).toBeTruthy();
    expect(screen.getByText(/because they're in it/)).toBeTruthy();
  });

  it('says why adding is closed instead of offering it', () => {
    show(gallery([], { canAdd: false, remaining: 0 }));
    expect(screen.getByText("You've added all 10 of your photos.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add photos' })).toBeNull();
  });

  it('says photos are off', () => {
    show(gallery([], { open: false, canAdd: false }));
    expect(screen.getByText('Photos are off for this event.')).toBeTruthy();
  });

  it('shows the intro once before the first upload', async () => {
    show(gallery([]));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Add photos' })));
    expect(screen.getByText('Before you post')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Choose photos' })));
    expect(localStorage.getItem(INTRO_SEEN_KEY)).toBe('1');
    expect(screen.queryByText('Before you post')).toBeNull();
  });

  it('offers the community only when the API allows it', () => {
    show(gallery([], { communityAudienceAllowed: true, communityName: 'YYC Climbers' }));
    const group = screen.getByRole('radiogroup', { name: 'Who sees these photos' });
    expect(within(group).getByRole('radio', { name: 'People who were there' })).toBeTruthy();
    expect(within(group).getByRole('radio', { name: 'Also members of YYC Climbers' })).toBeTruthy();
    expect(screen.getByText(/Members see it 2 days after you post/)).toBeTruthy();
  });

  it('tells a quiet uploader the host still sees their name', () => {
    show(gallery([], { viewerIsQuiet: true }));
    expect(screen.getByText(/You went quietly/)).toBeTruthy();
  });
});

describe('take-down', () => {
  async function openAndAsk(item: Recap) {
    show(gallery([item]));
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Open photo 1 of 1' })),
    );
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: "I'm in this photo" })),
    );
  }

  it('promises instant removal only when the API says so', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ result: 'removed' }), { status: 200 }),
    );
    await openAndAsk(base);
    expect(screen.getByText(/hidden from everyone right away/)).toBeTruthy();
    // The refresh after the take-down.
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 'removed' })))
      .mockResolvedValue(new Response(JSON.stringify(gallery([]))));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Take it down' })));
    expect(fetchMock).toHaveBeenCalledWith('/api/recaps/r1/take-me-out', { method: 'POST' });
    expect(screen.getByRole('status').textContent).toMatch(/It's down/);
    expect(screen.queryByRole('button', { name: 'Open photo 1 of 1' })).toBeNull();
  });

  it('asks for a review on a photo a moderator kept, and keeps it up', async () => {
    await openAndAsk({ ...base, takeDown: 'review' });
    expect(screen.getByText(/We've looked at this photo before/)).toBeTruthy();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ result: 'reported' })));
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Ask for a review' })),
    );
    expect(screen.getByRole('status').textContent).toMatch(/The photo stays up until then/);
    expect(screen.getByRole('button', { name: 'Open photo 1 of 1' })).toBeTruthy();
  });

  it('shows the uploader’s name only when the API gives it', async () => {
    show(gallery([base]));
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Open photo 1 of 1' })),
    );
    expect(screen.getByText('Someone who was there')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Photo from Ramsay crag day' })).toBeTruthy();
  });
});

describe('expired links', () => {
  it('fetches the gallery once for new links, then says it did not load', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(gallery([base]))));
    const { container } = show(gallery([base]));
    const img = container.querySelector('img')!;
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    await act(async () => fireEvent.error(img));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/events/e1/recaps');
    await act(async () => fireEvent.error(container.querySelector('img')!));
    expect(screen.getByText(/This photo didn't load/)).toBeTruthy();
  });
});
