import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SpotsBar } from './spots-bar';

const full = { taken: 8, min: 4, max: 8, open: 0 };

describe('SpotsBar for assistive tech', () => {
  it('reads the status, not a percentage', () => {
    const html = renderToStaticMarkup(
      <SpotsBar taken={6} min={8} max={10} open={4} mode="threshold" />,
    );
    expect(html).toContain('aria-valuetext="It happens if 2 more join"');
    expect(html).not.toMatch(/aria-valuetext="\d+%"/);
  });

  it('falls back to the numbers when closed', () => {
    const html = renderToStaticMarkup(<SpotsBar taken={6} min={4} max={8} open={2} closed />);
    expect(html).toMatch(/aria-valuetext="6 of 8/);
  });
});

describe('SpotsBar and the minimum', () => {
  // The mark is the only thing in the meter placed by an inset; the fill is a width.
  const mark = 'inset-inline-start';

  it('marks the minimum on a plan that depends on it, at its place on the meter', () => {
    const html = renderToStaticMarkup(<SpotsBar taken={3} min={5} max={10} open={7} />);
    expect(html).toContain('width:30%');
    expect(html).toContain(`${mark}:calc(50% - 1px)`);
  });

  it('has no mark on a free plan, which goes ahead whatever the count', () => {
    const html = renderToStaticMarkup(<SpotsBar taken={3} min={5} max={10} open={7} mode="free" />);
    expect(html).not.toContain(mark);
  });
});

describe('SpotsBar when full', () => {
  it('offers no waitlist for a free event, which has none', () => {
    const html = renderToStaticMarkup(<SpotsBar {...full} mode="free" />);
    expect(html).toContain('Full');
    expect(html).not.toContain('waitlist');
  });

  it('offers the waitlist for a paid event', () => {
    expect(renderToStaticMarkup(<SpotsBar {...full} mode="free" waitlist />)).toContain(
      'join the waitlist',
    );
    expect(renderToStaticMarkup(<SpotsBar {...full} mode="threshold" />)).toContain(
      'join the waitlist',
    );
  });

  it('counts a spot offered to someone on the waitlist as not free', () => {
    // One spot, nobody in it, but it is held for the person it was offered to.
    const offered = { taken: 0, min: 1, max: 1, open: 0 };
    const html = renderToStaticMarkup(<SpotsBar {...offered} mode="free" waitlist />);
    expect(html).toContain('join the waitlist');
    expect(html).not.toMatch(/1 spot left/i);
  });

  it('says how many are left from the open count', () => {
    const html = renderToStaticMarkup(<SpotsBar taken={2} min={1} max={6} open={3} mode="free" />);
    expect(html).toMatch(/3 spots left/i);
  });
});
