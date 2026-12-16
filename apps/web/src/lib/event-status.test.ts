import { describe, expect, it } from 'vitest';
import {
  eventBannerKey,
  isCalledOff,
  isJoinableNow,
  isLiveNow,
  isOverStatus,
  showsNoChargeNotice,
} from './event-status';

describe('isOverStatus', () => {
  it('treats paid_out like completed', () => {
    expect(isOverStatus('completed')).toBe(true);
    expect(isOverStatus('paid_out')).toBe(true);
  });
  it('is false while the event can still happen', () => {
    for (const s of ['draft', 'published', 'cancelled_by_host']) {
      expect(isOverStatus(s)).toBe(false);
    }
  });
});

describe('what an event still offers', () => {
  const now = new Date('2026-12-12T18:00:00Z');
  const soon = '2026-12-13T18:00:00Z';
  const past = '2026-12-11T18:00:00Z';
  it('offers joining only to an open or confirmed event that has not started', () => {
    expect(isJoinableNow({ status: 'open', startsAt: soon }, now)).toBe(true);
    expect(isJoinableNow({ status: 'confirmed', startsAt: soon }, now)).toBe(true);
    expect(isJoinableNow({ status: 'open', startsAt: past }, now)).toBe(false);
    for (const status of ['completed', 'paid_out', 'cancelled_by_host', 'not_happening', 'draft']) {
      expect(isJoinableNow({ status, startsAt: soon }, now)).toBe(false);
    }
  });
  it('says nobody is charged unless it happens only while the event is open', () => {
    expect(showsNoChargeNotice({ status: 'open', startsAt: soon }, now)).toBe(true);
    expect(showsNoChargeNotice({ status: 'confirmed', startsAt: soon }, now)).toBe(false);
    expect(showsNoChargeNotice({ status: 'completed', startsAt: past }, now)).toBe(false);
    expect(showsNoChargeNotice({ status: 'cancelled_by_host', startsAt: soon }, now)).toBe(false);
  });
  it('is live for the host until it ends, whatever the status still says', () => {
    expect(isLiveNow({ status: 'confirmed', endsAt: soon }, now)).toBe(true);
    expect(isLiveNow({ status: 'open', endsAt: soon }, now)).toBe(true);
    // Past its end but not yet completed by the job: no edit, share or cancel.
    expect(isLiveNow({ status: 'confirmed', endsAt: past }, now)).toBe(false);
    expect(isLiveNow({ status: 'open', endsAt: past }, now)).toBe(false);
    expect(isLiveNow({ status: 'draft', endsAt: soon }, now)).toBe(false);
  });
  it('knows a called-off event', () => {
    expect(isCalledOff('cancelled_by_host')).toBe(true);
    expect(isCalledOff('not_happening')).toBe(true);
    expect(isCalledOff('open')).toBe(false);
  });
});

describe('eventBannerKey', () => {
  it('says something for every event that is over, called off or not started', () => {
    for (const s of ['cancelled_by_host', 'not_happening', 'completed', 'paid_out', 'draft']) {
      expect(eventBannerKey(s, false)).not.toBeNull();
    }
    expect(eventBannerKey('not_happening', true)).toBe('event.notHappening');
  });
  it('is quiet for a live event that has not started', () => {
    expect(eventBannerKey('open', false)).toBeNull();
    expect(eventBannerKey('confirmed', false)).toBeNull();
    expect(eventBannerKey('open', true)).toBe('event.started');
  });
});
