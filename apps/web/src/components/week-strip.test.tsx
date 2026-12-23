import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildWeek, stripDays, type WeekStripDay } from '@outpost/validation';
import { WeekStrip } from './week-strip';

const NOW = new Date('2027-05-12T10:00:00-06:00');
const days = (marks: Record<string, Partial<WeekStripDay>> = {}) =>
  stripDays(buildWeek({ yours: [], events: [], now: NOW })).map((d) => ({
    ...d,
    ...marks[d.date],
  }));
/** What each link says: the day as drawn, then the rest for a screen reader. */
const names = (html: string) =>
  [...html.matchAll(/<a [^>]*>(.*?)<\/a>/g)].map((m) =>
    m[1]!.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'"),
  );

describe('WeekStrip', () => {
  it('says every mark in the link’s words, though it draws one', () => {
    const html = renderToStaticMarkup(
      <WeekStrip days={days({ '2027-05-13': { in: 1, people: 2, decisions: 1 } })} />,
    );
    expect(names(html).slice(0, 3)).toEqual([
      'Wed 12. Today',
      "Thu 13. You're in for 1 plan. 2 plans from your people. 1 go or no-go",
      'Fri 14',
    ]);
    // The key names the mark in use and no other.
    expect(html).toContain('You&#x27;re in</li>');
    expect(html).not.toContain('From your people');
  });

  it('marks today for screen readers, and says which day is chosen', () => {
    const html = renderToStaticMarkup(<WeekStrip days={days()} selected="2027-05-15" />);
    expect(html.match(/aria-current="date"/g)).toHaveLength(1);
    expect(names(html)[3]).toBe('Sat 15. Chosen day');
    expect(html).not.toContain('<ul');
  });

  it('has buttons that lead nowhere when a form picks a day with it', () => {
    const html = renderToStaticMarkup(
      <WeekStrip days={days()} selected="2027-05-15" onPick={() => {}} />,
    );
    expect(html).not.toContain('<a ');
    expect(html.match(/<button type="button"/g)).toHaveLength(7);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });
});
