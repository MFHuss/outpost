import { describe, expect, it } from 'vitest';
import { barSticks, isOverEventPage, joinOnScreen } from './event-page';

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
