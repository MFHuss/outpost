// Every text/background pairing the UI relies on must pass WCAG 2.2 AA, in light
// and in dark mode. Add a pair here whenever a component puts a role on another.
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

const TEXT = 4.5; // WCAG 1.4.3, body text
const NON_TEXT = 3; // WCAG 1.4.11, borders of controls, focus rings, icons that carry meaning

const pairs = [
  // [foreground, background, minimum ratio, why]
  ['text', 'canvas', TEXT, 'body text on the board'],
  ['text', 'surface', TEXT, 'body text on cards'],
  ['text', 'surface-muted', TEXT, 'body text on muted panels and tags'],
  ['text-muted', 'canvas', TEXT, 'secondary text'],
  ['text-muted', 'surface', TEXT, 'secondary text on cards'],
  ['text-muted', 'surface-muted', TEXT, 'secondary text on muted panels'],
  ['on-accent', 'accent', TEXT, 'primary button label'],
  ['on-accent', 'accent-pressed', TEXT, 'pressed button label'],
  ['accent-pressed', 'canvas', TEXT, 'green text links on the board'],
  ['accent-pressed', 'surface', TEXT, 'green text links on cards'],
  ['accent-pressed', 'accent-surface', TEXT, '"You\'re hosting" badge, active nav item'],
  ['accent-pressed', 'note', TEXT, 'green text on the date note'],
  ['text', 'note', TEXT, 'date note on event cards'],
  ['text-muted', 'note', TEXT, 'secondary text on the date note'],
  ['on-highlight', 'highlight', TEXT, 'highlighter marks'],
  ['on-inverse', 'inverse', TEXT, 'selected filter chips'],
  ['success', 'success-surface', TEXT, 'confirmed badge'],
  ['success', 'canvas', TEXT, '"You\'re in" on the board'],
  ['success', 'surface', TEXT, '"It\'s happening" on cards'],
  ['danger', 'danger-surface', TEXT, 'error message'],
  ['danger', 'canvas', TEXT, 'field errors on the board'],
  ['danger', 'surface', TEXT, 'field errors on cards'],
  ['info', 'canvas', TEXT, 'links'],
  ['info', 'surface', TEXT, 'links on cards'],
  ['info', 'surface-muted', TEXT, 'informational pills ("Open to plans")'],
  ['info', 'canvas', NON_TEXT, 'focus ring on the board'],
  ['info', 'surface', NON_TEXT, 'focus ring on cards'],
  ['border-strong', 'canvas', NON_TEXT, 'input borders on the board'],
  ['border-strong', 'surface', NON_TEXT, 'input borders on cards'],
  ['accent', 'canvas', NON_TEXT, 'primary button edge and accent icons on the board'],
  ['accent', 'surface', NON_TEXT, 'accent icons and filled tear-off tabs on cards'],
  ['pin', 'surface', NON_TEXT, 'push pins and map pins against paper'],
  ['border', 'canvas', 1.1, 'dividers are visible at all'],
];

const themes = { light: tokens.role, dark: tokens.dark.role };

test('dark mode defines every light role, and nothing else', () => {
  assert.deepEqual(Object.keys(themes.dark).sort(), Object.keys(themes.light).sort());
});

for (const [name, role] of Object.entries(themes)) {
  for (const [fg, bg, min, why] of pairs) {
    test(`${name}: ${fg} on ${bg} (${why}) >= ${min}:1`, () => {
      assert.ok(role[fg] && role[bg], `missing role ${fg} or ${bg}`);
      const ratio = contrast(role[fg], role[bg]);
      assert.ok(ratio >= min, `${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    });
  }
}
