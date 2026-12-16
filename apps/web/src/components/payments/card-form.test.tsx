// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cardStyle, cardSurface } from './card-form';

afterEach(() => document.documentElement.removeAttribute('style'));

describe('cardStyle', () => {
  it('keeps dark text on a light surface even when the page is dark', () => {
    // The page's dark theme must not reach the card field.
    document.documentElement.style.setProperty('--color-text', '#f3ece4');
    document.documentElement.style.setProperty('--color-surface', '#2e2620');
    const style = cardStyle();
    expect(style.base.color).not.toBe('#f3ece4');
    expect(style.base.color).toMatch(/^#/);
    expect(cardSurface).toMatch(/^#/);
    expect(cardSurface).not.toBe('#2e2620');
  });
});
