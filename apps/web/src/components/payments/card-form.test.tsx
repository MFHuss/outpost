// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cardStyle } from './card-form';

afterEach(() => document.documentElement.removeAttribute('style'));

describe('cardStyle', () => {
  it('follows the page colours, so the card number is readable in dark mode', () => {
    document.documentElement.style.setProperty('--color-text', '#f3ece4');
    document.documentElement.style.setProperty('--color-danger', '#ff8a7a');
    const style = cardStyle();
    expect(style.base.color).toBe('#f3ece4');
    expect(style.invalid.color).toBe('#ff8a7a');
  });

  it('falls back to the light tokens', () => {
    expect(cardStyle().base.color).toMatch(/^#/);
  });
});
