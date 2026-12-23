// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@outpost/i18n';
import type { Schemas } from '@outpost/api-client';
import * as S from './sample';
import { YourWeek } from './your-week';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  join: vi.fn(async () => {}),
  follow: vi.fn<(...a: unknown[]) => Promise<{ error?: string }>>(async () => ({})),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('../e/actions', () => ({ joinFromHome: mocks.join }));
vi.mock('@/app/(app)/social-actions', () => ({ followCommunity: mocks.follow }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: S.NOW });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const view = (
  home: Schemas['HomeDto'],
  communities: Schemas['CommunitySummaryDto'][] = [],
  now = S.NOW,
) => render(<YourWeek home={home} communities={communities} now={now} />);

/** A day of the agenda. */
const day = (date: string) => document.getElementById(`day-${date}`)!;
const titles = (el: HTMLElement) =>
  within(el)
    .queryAllByRole('heading', { level: 3 })
    .map((h) => h.textContent);
const words = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ');

describe('a week with plans', () => {
  it('puts each plan and go/no-go on its day, the person’s own first', () => {
    view(S.FULL);
    expect(titles(day('2027-05-13'))).toEqual(['Board games and tea']);
    // The ski day is Saturday, and is decided on Thursday.
    expect(words(day('2027-05-13'))).toMatch(
      /Board games and tea.*7:00 p\.m\. Go or no-go for Ski day at Sunshine\.Needs 2 more by then\./,
    );
    expect(titles(day('2027-05-15'))).toEqual(['Ski day at Sunshine', 'Coffee and crosswords']);
    expect(words(day('2027-05-15'))).toContain('Open. 2 plans from your people.');
    expect(words(day('2027-05-12'))).toContain('Today. Nothing on.');
    expect(screen.getByRole('region', { name: t('week.later') }).textContent).toContain('Campfire');
    expect(screen.getByText("That's your week. 4 plans from your people.")).toBeTruthy();
  });

  it('shows at most two host’s notes', () => {
    view(S.FULL);
    expect(screen.getByText(S.frisbee.hostNote!)).toBeTruthy();
    expect(screen.getByText(S.ski.hostNote!)).toBeTruthy();
    expect(screen.queryByText(S.run.hostNote!)).toBeNull();
    expect(screen.queryByText(S.coffee.hostNote!)).toBeNull();
  });

  it('says a plan from last night is still on, under today', () => {
    const party = S.plan('Late show', '2027-05-12T21:00:00-06:00', {
      hours: 5,
      viewer: S.games.viewer,
    });
    view(S.home({ yours: [party] }), [], new Date('2027-05-13T00:30:00-06:00'));
    expect(words(day('2027-05-13'))).toContain('On now, until 2:00 a.m.');
    expect(document.getElementById('day-2027-05-12')).toBeNull();
  });

  it('folds a busy column after three', () => {
    const busy = Array.from({ length: 6 }, (_, i) =>
      S.plan(`Plan ${i + 1}`, `2027-05-14T${10 + i}:00:00-06:00`),
    );
    view(S.home({ events: busy }));
    const folded = document.querySelector('details')!;
    expect(folded.querySelector('summary')!.textContent).toContain('Show 3 more');
    expect(titles(folded)).toEqual(['Plan 4', 'Plan 5', 'Plan 6']);
    // The list shows them all.
    expect(titles(day('2027-05-14'))).toHaveLength(6);
  });
});

describe('the button on a plan from your people', () => {
  const button = (title: string) =>
    within(document.getElementById('day-2027-05-14')!).queryByRole('button', {
      name: `${t('planCard.inToo')}: ${title}`,
    });
  const link = (title: string) =>
    within(document.getElementById('day-2027-05-14')!).queryByRole('link', {
      name: `${t('planCard.seePlan')}: ${title}`,
    });
  const friday = (title: string, o: object = {}) =>
    S.plan(title, '2027-05-14T18:00:00-06:00', { visibility: 'open', ...o });

  it('joins a free, open plan with room; every other plan is a link', async () => {
    view(
      S.home({
        events: [
          friday('Frisbee'),
          friday('Pottery', { visibility: 'approval' }),
          friday('Trivia', { spots: { taken: 8, min: 1, max: 8, open: 0 } }),
          friday('Skiing', { price: S.ski.price }),
        ],
      }),
    );
    for (const title of ['Pottery', 'Trivia', 'Skiing']) {
      expect(button(title), title).toBeNull();
      expect(link(title), title).toBeTruthy();
    }
    expect(link('Frisbee')).toBeNull();
    await act(async () => fireEvent.click(button('Frisbee')!));
    expect(mocks.join).toHaveBeenCalledWith(
      { eventId: 'frisbee', slug: 'frisbee' },
      expect.any(FormData),
    );
  });

  it('is a link on a first plan from Explore: "too" is about people you know', () => {
    const picks: Schemas['HomePickDto'][] = [{ event: friday('Frisbee'), reason: 'popular' }];
    view(S.home({ newHere: true, picks }));
    expect(button('Frisbee')).toBeNull();
    expect(link('Frisbee')).toBeTruthy();
  });
});

describe('a quiet week', () => {
  it('says so for each day, counts nobody, and is not day one', () => {
    view(S.home({ yours: [S.campfire] }));
    expect(words(day('2027-05-14'))).toContain(t('week.nothingFromPeople'));
    expect(screen.getByText(t('week.end'))).toBeTruthy();
    expect(screen.queryByText(t('week.dayOne'))).toBeNull();
    expect(within(day('2027-05-18')).getByText(t('shell.makePlan'))).toBeTruthy();
  });
});

describe('day one', () => {
  const newHere = (o: Partial<Schemas['HomeDto']> = {}) => S.home({ newHere: true, ...o });
  const picks: Schemas['HomePickDto'][] = [
    { event: S.frisbee, reason: 'for_you' },
    { event: S.run, reason: 'popular' },
  ];
  /** Every link of the strip leads to something on the page. */
  const stripLeadsSomewhere = () => {
    const strip = screen.getByRole('list', { name: t('weekStrip.label') });
    const links = within(strip).getAllByRole('link');
    expect(links).toHaveLength(7);
    for (const a of links) {
      expect(document.getElementById(a.getAttribute('href')!.slice(1))).toBeTruthy();
    }
  };

  it('offers the picks on their days with the list each came from, and marks nothing', () => {
    view(newHere({ picks }), [S.community('Bow River Run Club')]);
    expect(screen.getByText(t('week.dayOne'))).toBeTruthy();
    expect(words(day('2027-05-14'))).toMatch(/After-work frisbee.*For you/);
    expect(words(day('2027-05-16'))).toContain('Easy trail run');
    expect(words(day('2027-05-16'))).toContain(t('explore.popular'));
    expect(screen.queryByText(t('weekStrip.keyPeople'))).toBeNull();
    stripLeadsSomewhere();
  });

  it('with communities only, and with nothing at all', () => {
    view(newHere(), [S.community('Bow River Run Club')]);
    expect(screen.queryByText(t('week.picksTitle'))).toBeNull();
    expect(screen.getByRole('region', { name: t('week.communitiesOnly') })).toBeTruthy();
    stripLeadsSomewhere();
    cleanup();

    view(newHere());
    expect(screen.getByText(t('home.newHere'))).toBeTruthy();
    stripLeadsSomewhere();
  });

  it('is an ordinary week once the person has a plan, even with no people yet', () => {
    view(newHere({ yours: [S.games] }), [S.community('Bow River Run Club')]);
    expect(screen.queryByText(t('week.dayOne'))).toBeNull();
    expect(titles(day('2027-05-13'))).toEqual(['Board games and tea']);
    expect(screen.getByRole('region', { name: t('week.communitiesOnly') })).toBeTruthy();
  });

  it('follows an open community and says so; one that asks first is a link only', async () => {
    const both = [S.community('Bow River Run Club'), S.community('Quiet Readers', 'request')];
    view(newHere(), both);
    expect(screen.queryByRole('button', { name: 'Follow Quiet Readers' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Quiet Readers' })).toBeTruthy();

    const follow = screen.getByRole('button', { name: 'Follow Bow River Run Club' });
    mocks.follow.mockResolvedValueOnce({ error: 'errors.generic' });
    await act(async () => fireEvent.click(follow));
    expect(screen.getByRole('alert').textContent).toBe(t('errors.generic'));

    await act(async () => fireEvent.click(follow));
    const notice = screen.getByText(t('week.nowFollowing', { name: 'Bow River Run Club' }));
    expect(document.activeElement).toBe(notice);
  });
});

describe('left open past midnight', () => {
  it('asks for the page once, a moment after Calgary’s midnight', () => {
    view(S.FULL);
    act(() => void vi.advanceTimersByTime(13 * 3_600_000));
    expect(mocks.refresh).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(3_600_000 + 2_000));
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });
});
