import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { colors, fontSize, noteTilt, radius, shadows, space, tapTarget, toPx } from './theme';

describe('theme from design tokens', () => {
  it('converts CSS lengths to points', () => {
    expect(toPx('1rem')).toBe(16);
    expect(toPx('0.875rem')).toBe(14);
    expect(toPx('10px')).toBe(10);
    expect(toPx(4)).toBe(4);
    expect(() => toPx('1em')).toThrow();
  });

  it('reads the shared tokens', () => {
    expect(colors.canvas).toBe('#f4eada');
    expect(colors.accent).toBe('#2e6b3c');
    expect(space[4]).toBe(16);
    expect(radius.pill).toBe(999);
    expect(fontSize.base).toBe(16);
    expect(tapTarget).toBe(44);
  });

  it('writes shadows and the tilt the way React Native reads them', () => {
    expect(shadows.note.boxShadow).toMatch(/^-?\d+px -?\d+px \d+px -?\d+px #[0-9a-f]{8}$/i);
    expect(noteTilt).toMatch(/deg$/);
  });

  it('keeps the native splash colours in step with the tokens', () => {
    const config = readFileSync(new URL('../../app.config.ts', import.meta.url), 'utf8');
    expect(config).toContain(`const CANVAS = '${colors.canvas}'`);
    expect(config).toContain(`const BRAND = '${colors.brand}'`);
  });
});
