// Every text/background pairing the UI relies on must pass WCAG 2.2 AA.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokens } from '../dist/tokens.js';

function luminance(hex) {
  const [r, g, b] = hex
    .replace('#', '')
    .slice(0, 6)
    .match(/../g)
    .map((c) => parseInt(c, 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const role = tokens.role;
const pairs = [
  // [foreground, background, minimum ratio, why]
  ['text', 'canvas', 4.5, 'body text'],
  ['text', 'surface-muted', 4.5, 'body text on muted panels'],
  ['text-muted', 'canvas', 4.5, 'secondary text'],
  ['text-muted', 'surface', 4.5, 'secondary text on cards'],
  ['on-accent', 'accent', 4.5, 'primary button label'],
  ['on-accent', 'accent-pressed', 4.5, 'pressed button label'],
  ['accent-pressed', 'canvas', 4.5, 'ember text links'],
  ['success', 'success-surface', 4.5, 'confirmed badge'],
  ['danger', 'danger-surface', 4.5, 'error message'],
  ['info', 'canvas', 4.5, 'links'],
  ['border', 'canvas', 1.1, 'dividers are visible at all'],
];

for (const [fg, bg, min, why] of pairs) {
  test(`${fg} on ${bg} (${why}) >= ${min}:1`, () => {
    const ratio = contrast(role[fg], role[bg]);
    assert.ok(ratio >= min, `${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
  });
}
