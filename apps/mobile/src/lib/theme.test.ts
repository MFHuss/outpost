import { describe, expect, it } from 'vitest';
import { colors, fontSize, radius, space, splitHexAlpha, tapTarget, toPx } from './theme';

describe('theme from design tokens', () => {
  it('converts CSS lengths to points', () => {
    expect(toPx('1rem')).toBe(16);
    expect(toPx('0.875rem')).toBe(14);
    expect(toPx('10px')).toBe(10);
    expect(toPx(4)).toBe(4);
    expect(() => toPx('1em')).toThrow();
  });

  it('splits 8-digit hex into colour and opacity', () => {
    expect(splitHexAlpha('#2D160814')).toEqual({ color: '#2D1608', opacity: 20 / 255 });
    expect(splitHexAlpha('#ffffff')).toEqual({ color: '#ffffff', opacity: 1 });
  });

  it('reads the shared tokens', () => {
    expect(colors.canvas).toBe('#fff8f4');
    expect(colors.accent).toBe('#c84a26');
    expect(space[4]).toBe(16);
    expect(radius.pill).toBe(999);
    expect(fontSize.base).toBe(16);
    expect(tapTarget).toBe(44);
  });
});
