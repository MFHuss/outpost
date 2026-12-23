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

/** The three backgrounds most things sit on: the page, a card, and an input or the header. */
const everywhere = (fg, min, why) =>
  ['canvas', 'surface', 'surface-raised'].map((bg) => [fg, bg, min, why]);

const pairs = [
  // [foreground, background, minimum ratio, why]
  ...everywhere('text', TEXT, 'body text'),
  ...everywhere('text-muted', TEXT, 'secondary text'),
  ...everywhere('accent-pressed', TEXT, 'green text links and "I\'m in too"'),
  ...everywhere('signal', TEXT, 'times, today, deadlines'),
  ...everywhere('danger', TEXT, 'field errors'),
  ...everywhere('info', TEXT, 'links and the focus ring'),
  ...everywhere('signal-line', NON_TEXT, 'tab underline, strip marks, timeline dots'),
  ...everywhere('border-strong', NON_TEXT, 'edges of inputs and secondary buttons'),
  ...everywhere('accent', NON_TEXT, 'primary button edge and accent icons'),
  ['text', 'surface-muted', TEXT, 'body text on muted panels'],
  ['text-muted', 'surface-muted', TEXT, 'secondary text on muted panels'],
  ['signal', 'surface-muted', TEXT, 'a time on a muted panel'],
  ['on-accent', 'accent', TEXT, 'primary button label'],
  ['on-accent', 'accent-pressed', TEXT, 'pressed button label'],
  ['accent-pressed', 'accent-surface', TEXT, 'tags, chosen chips, "You\'re in"'],
  ['text', 'accent-surface', TEXT, 'hint panels'],
  ['text-muted', 'accent-surface', TEXT, 'secondary text on hint panels'],
  ['text', 'signal-surface', TEXT, 'the time on a plan with no photo, initials'],
  ['on-signal-surface', 'signal-surface', TEXT, 'icon and small text on the peach block'],
  ['on-note', 'note', TEXT, 'text on the yellow note'],
  ['on-note-muted', 'note', TEXT, 'the name under a note'],
  // Screens not rebuilt yet still put these on the note colour. Remove each with its last
  // use: the date block, initials and the open-to-plans cards.
  ['text', 'note', TEXT, 'date block on event cards'],
  ['text-muted', 'note', TEXT, 'secondary text on the old notes'],
  ['accent-pressed', 'note', TEXT, 'icon and links on the old notes'],
  ['on-highlight', 'highlight', TEXT, 'initials'],
  ['on-inverse', 'inverse', TEXT, 'map pin labels'],
  ['success', 'success-surface', TEXT, 'confirmed badge'],
  ['success', 'canvas', TEXT, '"You\'re in" on the page'],
  ['success', 'surface', TEXT, '"It\'s happening" on cards'],
  ['danger', 'danger-surface', TEXT, 'error message'],
  ['info', 'surface-muted', TEXT, 'informational pills ("Open to plans")'],
  ['pin', 'surface', NON_TEXT, 'map pins'],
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
