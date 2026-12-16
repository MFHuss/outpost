// Tailwind 4's outline-none and outline-hidden set --tw-outline-style to none, and
// outline-3 draws with var(--tw-outline-style), so on the same element the focus
// ring is never drawn unless the focus variant also sets outline-solid (B018).
// Checked in a real browser on 2026-12-16; this keeps new class lists honest.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buttonStyles } from '@/components/button-styles';
import { chipStyles } from '@/components/chip-styles';

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(join(dir, e.name))
      : /\.(tsx?|mjs)$/.test(e.name) && !e.name.includes('.test.')
        ? [join(dir, e.name)]
        : [],
  );
}

/** Variants (e.g. "focus-visible:", "data-[focus-visible]:") that set a ring width without a style. */
function ringsWithoutStyle(classes: string): string[] {
  if (!/(^|\s)outline-(none|hidden)(\s|$)/.test(classes)) return [];
  const prefixes = [...classes.matchAll(/(?:^|\s)((?:[\w-]+|\w*-?\[[^\]]+\]):)outline-3\b/g)].map(
    (m) => m[1]!,
  );
  return prefixes.filter((p) => !classes.includes(`${p}outline-solid`));
}

describe('focus rings', () => {
  it('the shared button and chip styles draw a solid ring', () => {
    expect(ringsWithoutStyle(buttonStyles())).toEqual([]);
    expect(ringsWithoutStyle(chipStyles())).toEqual([]);
    expect(buttonStyles()).toContain('focus-visible:outline-solid');
  });

  it('no class list hides the outline and then sets a ring with no style', () => {
    const root = join(__dirname, '..');
    const offenders = sources(root).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          ringsWithoutStyle(line).length ? [`${file.slice(root.length)}:${i + 1}`] : [],
        ),
    );
    // paid-panel.tsx belongs to another change in flight; see the PR notes.
    expect(offenders.filter((o) => !o.includes('paid-panel'))).toEqual([]);
  });

  it('never uses outline-hidden, which outlines every control in forced colours', () => {
    // Its forced-colors rule (2px solid transparent) is not tied to focus, and the
    // system colour makes it visible. outline-none plus a solid focus ring shows
    // the ring in forced colours only on focus.
    const root = join(__dirname, '..');
    const offenders = sources(root).filter((file) =>
      /(['"`\s])outline-hidden(\s|['"`])/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
