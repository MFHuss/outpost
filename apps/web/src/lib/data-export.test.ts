import { describe, expect, it } from 'vitest';
import { t } from '@outpost/i18n';
import { exportScreen, idleLines, readyAnnouncement, type ExportState } from './data-export';

const now = new Date('2026-12-17T18:00:00Z');
const later = '2026-12-18T18:00:00.000Z';
const earlier = '2026-12-17T06:00:00.000Z';

const copy = (over: Partial<NonNullable<ExportState['export']>>): ExportState['export'] => ({
  status: 'ready',
  includeAddresses: false,
  requestedAt: earlier,
  readyAt: earlier,
  expiresAt: later,
  jsonBytes: 10,
  htmlBytes: 20,
  counts: { events: 4, people: 2, notifications: 9 },
  ...over,
});

const state = (over: Partial<ExportState>): ExportState => ({
  available: true,
  unavailableReason: null,
  privateAddressCount: 0,
  nextAllowedAt: null,
  export: null,
  contents: { sections: ['Account'], notIncluded: ['Secrets'] },
  ...over,
});

describe('exportScreen', () => {
  it('is unavailable while the owner has not switched copies on, whatever the copy says', () => {
    for (const reason of ['export_retention_unset', 'feature_unavailable'] as const) {
      expect(
        exportScreen(state({ available: false, unavailableReason: reason, export: copy({}) }), now),
      ).toEqual({ kind: 'unavailable' });
    }
  });

  it('offers a first copy when there has never been one', () => {
    expect(exportScreen(state({}), now)).toEqual({
      kind: 'idle',
      last: 'none',
      expiredOn: null,
      askAgainAfter: null,
    });
  });

  it('waits while a copy is queued or being made', () => {
    for (const status of ['queued', 'building'] as const) {
      expect(exportScreen(state({ export: copy({ status, expiresAt: null }) }), now)).toEqual({
        kind: 'building',
        requestedAt: earlier,
      });
    }
  });

  it('shows a ready copy with its end date and counts', () => {
    expect(exportScreen(state({ export: copy({}), nextAllowedAt: later }), now)).toEqual({
      kind: 'ready',
      expiresAt: later,
      includeAddresses: false,
      counts: { events: 4, people: 2, notifications: 9 },
      askAgainAfter: later,
    });
  });

  it('leaves out counts it was not given, rather than showing zeros', () => {
    const s = exportScreen(state({ export: copy({ counts: { events: 1 } }) }), now);
    expect(s).toMatchObject({ kind: 'ready', counts: null });
  });

  it('shows a ready copy whose end has passed as expired', () => {
    expect(exportScreen(state({ export: copy({ expiresAt: earlier }) }), now)).toEqual({
      kind: 'idle',
      last: 'expired',
      expiredOn: earlier,
      askAgainAfter: null,
    });
  });

  it('shows an expired copy and offers a new one', () => {
    expect(
      exportScreen(state({ export: copy({ status: 'expired', expiresAt: earlier }) }), now),
    ).toMatchObject({ kind: 'idle', last: 'expired', askAgainAfter: null });
  });

  it('says a failed copy failed and allows a retry when the API does', () => {
    expect(
      exportScreen(state({ export: copy({ status: 'failed', expiresAt: null }) }), now),
    ).toEqual({ kind: 'idle', last: 'failed', expiredOn: null, askAgainAfter: null });
  });

  it("says today's copy is used up until the API's date, then lets them ask again", () => {
    // A deleted copy reads as none, with the day's limit still set.
    expect(exportScreen(state({ nextAllowedAt: later }), now)).toMatchObject({
      kind: 'idle',
      last: 'none',
      askAgainAfter: later,
    });
    expect(exportScreen(state({ nextAllowedAt: earlier }), now)).toMatchObject({
      askAgainAfter: null,
    });
  });
});

describe('idleLines', () => {
  const idle = (over: Partial<Extract<ReturnType<typeof exportScreen>, { kind: 'idle' }>>) =>
    ({ kind: 'idle', last: 'none', expiredOn: null, askAgainAfter: null, ...over }) as Extract<
      ReturnType<typeof exportScreen>,
      { kind: 'idle' }
    >;

  it('says an ended copy ended, never that it was deleted on the date', () => {
    expect(idleLines(idle({ last: 'expired', expiredOn: earlier }))).toEqual([
      { key: 'yourData.expired', date: earlier },
    ]);
    expect(t('yourData.expired', { date: 'Thursday' })).not.toMatch(/delet/i);
  });

  it('gives a failed copy with the limit reached its own sentence and the time to ask again', () => {
    expect(idleLines(idle({ last: 'failed', askAgainAfter: later }))).toEqual([
      { key: 'yourData.failedWait', date: later },
    ]);
    expect(t('yourData.failedWait', { date: 'Thursday' })).not.toMatch(/try again\./i);
  });

  it('keeps "try again" for a failed copy that may be asked for now', () => {
    expect(idleLines(idle({ last: 'failed' }))).toEqual([{ key: 'yourData.failed' }]);
  });

  it('says one copy a day only while the day is used up', () => {
    expect(idleLines(idle({ askAgainAfter: later })).map((l) => l.key)).toEqual([
      'yourData.oneADay',
      'yourData.nextAllowed',
    ]);
    expect(idleLines(idle({}))).toEqual([]);
  });
});

describe('readyAnnouncement', () => {
  it('announces the copy turning ready, and nothing on a page opened on a ready copy', () => {
    expect(readyAnnouncement('ready', true)).toBe(t('yourData.readyAnnounce'));
    expect(readyAnnouncement('ready', false)).toBe('');
    expect(readyAnnouncement('idle', true)).toBe('');
  });

  it('is the same text on every poll, so a refresh that finds nothing new says nothing', () => {
    expect(readyAnnouncement('building', true)).toBe('');
    expect(readyAnnouncement('ready', true)).toBe(readyAnnouncement('ready', true));
  });
});
