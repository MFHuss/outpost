import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  colors,
  fontSize,
  handCorners,
  handRadius,
  pinning,
  radius,
  space,
  splitHexAlpha,
  tapTarget,
  toPx,
} from './theme';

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
    expect(colors.canvas).toBe('#e7d7bd');
    expect(colors.accent).toBe('#2e6b3c');
    expect(space[4]).toBe(16);
    expect(radius.pill).toBe(999);
    expect(fontSize.base).toBe(16);
    expect(tapTarget).toBe(44);
  });

  it('reads the uneven card corners in CSS order', () => {
    expect(handCorners('14px 9px 16px 10px')).toEqual({
      borderTopLeftRadius: 14,
      borderTopRightRadius: 9,
      borderBottomRightRadius: 16,
      borderBottomLeftRadius: 10,
    });
    expect(handRadius.borderTopLeftRadius).toBeGreaterThan(0);
    expect(() => handCorners('14px 9px')).toThrow();
  });

  it('pins the same card the same way every time', () => {
    expect(pinning('saturday-skate-bowness')).toEqual(pinning('saturday-skate-bowness'));
    expect(pinning('saturday-skate-bowness').tilt).toMatch(/deg$/);
  });

  it('keeps the native splash colours in step with the tokens', () => {
    const config = readFileSync(new URL('../../app.config.ts', import.meta.url), 'utf8');
    expect(config).toContain(`const CANVAS = '${colors.canvas}'`);
    expect(config).toContain(`const BRAND = '${colors.brand}'`);
  });
});
