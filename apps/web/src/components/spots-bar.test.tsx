import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SpotsBar } from './spots-bar';

const full = { taken: 8, min: 4, max: 8 };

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
