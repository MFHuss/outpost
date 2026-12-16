import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SpotsBar } from './spots-bar';

const full = { taken: 8, min: 4, max: 8 };

describe('SpotsBar for assistive tech', () => {
  it('reads the status, not a percentage', () => {
    const html = renderToStaticMarkup(<SpotsBar taken={6} min={8} max={10} mode="threshold" />);
    expect(html).toContain('aria-valuetext="It happens if 2 more join"');
    expect(html).not.toMatch(/aria-valuetext="\d+%"/);
  });

  it('falls back to the numbers when closed', () => {
    const html = renderToStaticMarkup(<SpotsBar taken={6} min={4} max={8} closed />);
    expect(html).toMatch(/aria-valuetext="6 of 8/);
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
});
