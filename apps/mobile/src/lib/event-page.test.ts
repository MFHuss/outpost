import { describe, expect, it } from 'vitest';
import {
  barSticks,
  isOverEventPage,
  joinOnScreen,
  refusedJoinKey,
  stillRefused,
  wayToEventPage,
} from './event-page';

describe('the bar at the foot of the event page', () => {
  const join = { y: 700, height: 300 };

  it('is needed until enough of the join section is on screen, from either side', () => {
    expect(joinOnScreen({ top: 0, bottom: 700 }, join)).toBe(false);
    expect(joinOnScreen({ top: 0, bottom: 747 }, join)).toBe(false);
    expect(joinOnScreen({ top: 0, bottom: 748 }, join)).toBe(true);
    expect(joinOnScreen({ top: 952, bottom: 1700 }, join)).toBe(true);
    expect(joinOnScreen({ top: 953, bottom: 1700 }, join)).toBe(false);
  });

  it('stays put when stepping aside gives the page more room, and before anything is measured', () => {
    const bar = 84;
    // Just on screen with the bar, so still on screen without it.
    expect(joinOnScreen({ top: 48, bottom: 748 }, join)).toBe(true);
    expect(joinOnScreen({ top: 48, bottom: 748 + bar }, join)).toBe(true);
    expect(joinOnScreen({ top: 0, bottom: 700 }, null)).toBe(false);
    expect(joinOnScreen({ top: 0, bottom: 700 }, { y: 100, height: 0 })).toBe(false);
  });

  it('counts a section smaller than the margin', () => {
    expect(joinOnScreen({ top: 0, bottom: 730 }, { y: 700, height: 52 })).toBe(true);
  });

  it('does not stick on a phone on its side or at twice the text size', () => {
    expect(barSticks({ height: 800, fontScale: 1.3 })).toBe(true);
    expect(barSticks({ height: 411, fontScale: 1 })).toBe(false);
    expect(barSticks({ height: 800, fontScale: 2 })).toBe(false);
  });
});

describe('leaving the screen after joining', () => {
  const page = { name: 'e/[slug]/index', params: { slug: 'ski', invite: 'x' } };
  const joined = { name: 'e/[slug]/in', params: { slug: 'ski' } };

  it('goes back only to this plan’s own page', () => {
    expect(isOverEventPage({ index: 1, routes: [page, joined] }, 'ski')).toBe(true);
    expect(isOverEventPage({ index: 1, routes: [{ name: '(tabs)' }, joined] }, 'ski')).toBe(false);
    expect(isOverEventPage({ index: 1, routes: [page, joined] }, 'run')).toBe(false);
    expect(isOverEventPage({ index: 0, routes: [joined] }, 'ski')).toBe(false);
    expect(isOverEventPage(undefined, 'ski')).toBe(false);
  });
});

describe('a join from Home that was refused', () => {
  const plan = (over: object = {}) => ({
    price: null,
    spots: { open: 3 },
    viewer: { participationStatus: null },
    ...over,
  });

  it('says the plan filled up, or that they are not in yet while they can still try', () => {
    const full = plan({ spots: { open: 0 } });
    expect(refusedJoinKey(full, { joinable: true, bar: false })).toBe('errors.api.event_full');
    expect(refusedJoinKey(plan(), { joinable: true, bar: true })).toBe('joined.notYet');
  });

  it('says nothing once they are in, or when the page says why itself', () => {
    const going = plan({ spots: { open: 0 }, viewer: { participationStatus: 'going' } });
    expect(refusedJoinKey(going, { joinable: true, bar: false })).toBeNull();
    expect(refusedJoinKey(plan(), { joinable: false, bar: false })).toBeNull();
  });
});

describe('answering a refused join once', () => {
  it('outlives the cleared address, until they have a spot, and does not come back after', () => {
    let told = stillRefused(false, 'no', null);
    expect(told).toBe(true);
    told = stillRefused(told, undefined, null);
    expect(told).toBe(true);
    told = stillRefused(told, undefined, 'going');
    expect(told).toBe(false);
    expect(stillRefused(told, undefined, 'cancelled')).toBe(false);
  });

  it('says nothing to someone who opened the page any other way', () => {
    expect(stillRefused(false, undefined, null)).toBe(false);
  });
});

describe('the screen after joining, for someone who is not going', () => {
  const page = { name: 'e/[slug]/index', params: { slug: 'ski' } };
  const joined = { name: 'e/[slug]/in', params: { slug: 'ski' } };
  const over = { index: 1, routes: [page, joined] };

  it('leaves for the event page: back to it, or in its own place', () => {
    const now = { elsewhere: true, focused: true };
    expect(wayToEventPage(now, over, 'ski')).toBe('back');
    expect(wayToEventPage(now, { index: 0, routes: [joined] }, 'ski')).toBe('replace');
    expect(wayToEventPage({ ...now, elsewhere: false }, over, 'ski')).toBeNull();
  });

  it('leaves the screen on top of it alone', () => {
    const covered = { index: 1, routes: [joined, page] };
    expect(wayToEventPage({ elsewhere: true, focused: false }, covered, 'ski')).toBeNull();
  });
});
