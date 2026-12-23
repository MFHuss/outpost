import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/lib/api', () => ({ serverApi: async () => ({ GET: get }) }));
vi.mock('./mark-all-read', () => ({ MarkAllRead: () => <button>Mark all read</button> }));

const { default: NotificationsPage } = await import('./page');

const row = (id: string, read: boolean) => ({
  id,
  kind: 'new_friend',
  read,
  createdAt: '2027-01-14T02:00:00.000Z',
  payload: { personName: 'Priya', personUsername: 'priya' },
});

function answer(page: { items: unknown[]; nextBefore?: string | null }, unread: number) {
  get.mockImplementation(async (path: string) =>
    path === '/v1/notifications/unread-count' ? { data: { count: unread } } : { data: page },
  );
}

const html = async (before?: string) =>
  renderToStaticMarkup(await NotificationsPage({ searchParams: Promise.resolve({ before }) }));

beforeEach(() => get.mockReset());

describe('NotificationsPage', () => {
  it('links to older notifications and asks for them by cursor', async () => {
    answer({ items: [row('n1', true)], nextBefore: 'c30' }, 0);
    expect(await html()).toContain('href="/notifications?before=c30"');
    await html('c30');
    expect(get).toHaveBeenCalledWith('/v1/notifications', { params: { query: { before: 'c30' } } });
  });

  it('opens the Your data page for a ready copy, never a file', async () => {
    answer(
      {
        items: [{ ...row('n2', false), kind: 'data_export_ready', payload: {} }],
        nextBefore: null,
      },
      1,
    );
    const page = await html();
    expect(page).toContain('Your copy of your data is ready');
    expect(page).toContain('href="/you/settings/your-data"');
  });

  it('offers Mark all read when the unread ones are on an older page', async () => {
    answer({ items: [row('n1', true)], nextBefore: 'c30' }, 2);
    expect(await html()).toContain('Mark all read');
  });

  it('marks unread rows in text, not only with the dot', async () => {
    answer({ items: [row('n1', false), row('n2', true)] }, 1);
    const page = await html();
    expect(page.match(/<span class="sr-only">New: <\/span>/g)).toHaveLength(1);
  });

  it('lets a host block the person behind a request from the inbox, and only there (D002)', async () => {
    answer(
      {
        items: [{ ...row('n1', false), kind: 'join_request' }, row('n2', true)],
      },
      1,
    );
    const page = await html();
    expect(page.match(/Block Priya/g)).toHaveLength(1);
  });

  it('shows no older link on the last page', async () => {
    answer({ items: [row('n1', true)], nextBefore: null }, 0);
    const page = await html();
    expect(page).not.toContain('before=');
    expect(page).not.toContain('Mark all read');
  });

  it('names the event for a venue update and opens its manage page', async () => {
    answer(
      {
        items: [
          {
            id: 'v1',
            kind: 'venue_booking',
            read: false,
            createdAt: '2027-01-14T02:00:00.000Z',
            payload: { eventSlug: 'board-games-k3m9qa', eventTitle: 'Board games and chili' },
          },
        ],
      },
      1,
    );
    const page = await html();
    expect(page).toContain('About the venue for Board games and chili');
    expect(page).toContain('href="/e/board-games-k3m9qa/manage"');
  });

  it('tells a host how go/no-go went, and opens the manage page', async () => {
    const about = { eventSlug: 'futsal-k3m9qa', eventTitle: 'Futsal at Genesis' };
    answer(
      {
        items: [
          { ...row('g1', false), kind: 'host_happening', payload: { ...about, peopleIn: 6 } },
          { ...row('g2', false), kind: 'host_not_happening', payload: about },
        ],
      },
      2,
    );
    const page = (await html()).replace(/&#x27;/g, "'");
    expect(page).toContain('Futsal at Genesis is happening. 6 people are in.');
    expect(page).toContain("Futsal at Genesis isn't happening. Nobody was charged.");
    expect(page.match(/href="\/e\/futsal-k3m9qa\/manage"/g)).toHaveLength(2);
  });

  it('names the venue and what happened when the row carries them', async () => {
    answer(
      {
        items: [
          {
            id: 'v2',
            kind: 'venue_booking',
            read: false,
            createdAt: '2027-01-14T02:00:00.000Z',
            payload: {
              eventSlug: 'board-games-k3m9qa',
              eventTitle: 'Board games and chili',
              venueName: "Vern's Hall",
              venueNotice: 'no',
            },
          },
        ],
      },
      1,
    );
    const page = (await html()).replace(/&#x27;/g, "'");
    expect(page).toContain("⁨Vern's Hall⁩");
    expect(page).not.toContain('About the venue for');
  });
});
