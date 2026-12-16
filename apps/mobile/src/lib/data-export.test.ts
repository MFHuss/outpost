import { describe, expect, it } from 'vitest';
import {
  exportScreen,
  POLL_EVERY_MS,
  POLL_FOR_MS,
  pollInterval,
  type ExportState,
} from './data-export';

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
      });
    }
  });

  it('shows a ready copy with its end date and counts', () => {
    expect(exportScreen(state({ export: copy({}), nextAllowedAt: later }), now)).toEqual({
      kind: 'ready',
      expiresAt: later,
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

describe('pollInterval', () => {
  it('asks every 10 seconds while a copy is being made, for 5 minutes, and not otherwise', () => {
    expect(pollInterval({ kind: 'building' }, 0)).toBe(POLL_EVERY_MS);
    expect(pollInterval({ kind: 'building' }, POLL_FOR_MS)).toBe(false);
    expect(pollInterval({ kind: 'unavailable' }, 0)).toBe(false);
    expect(pollInterval(undefined, 0)).toBe(false);
  });
});
