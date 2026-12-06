#!/usr/bin/env node
// Fails the build if user-facing copy breaks the house rules (design-system.md, section 4):
//   - no em dashes in UI strings, stories, emails or the public README;
//   - no AI-typical words in UI strings.
// Vale does the wider prose checks; this is the cheap guard that always runs.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * Paths whose text reaches users. Internal docs are left out: their tables use
 * the character as an empty-cell marker, and the design docs name the rule itself.
 */
const EM_DASH_SCOPES = [
  'packages/i18n/locales',
  'apps/web/src',
  'apps/api/src',
  'README.md',
  'SECURITY.md',
  'apps/mobile/src',
];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', 'generated', 'storybook-static']);
const TEXT_EXT = /\.(json|tsx?|mjs|md)$/;

const BANNED_WORDS = [
  'seamless',
  'seamlessly',
  'elevate',
  'unlock',
  'empower',
  'effortless',
  'effortlessly',
  'delve',
  'journey',
  'curated',
  'game-changer',
  'revolutionize',
  'supercharge',
  'leverage',
  'cutting-edge',
];

function* walk(path) {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  if (stat.isFile()) {
    if (TEXT_EXT.test(path)) yield path;
    return;
  }
  for (const entry of readdirSync(path)) {
    if (!SKIP_DIRS.has(entry)) yield* walk(join(path, entry));
  }
}

const problems = [];

for (const scope of EM_DASH_SCOPES) {
  for (const file of walk(join(root, scope))) {
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (line.includes('—')) {
          problems.push(
            `${relative(root, file)}:${i + 1}: em dash (use a comma, colon, period or parentheses)`,
          );
        }
      });
  }
}

const wordPattern = new RegExp(`\\b(${BANNED_WORDS.join('|')})\\b`, 'i');
function checkStrings(node, path, file) {
  if (typeof node === 'string') {
    const hit = wordPattern.exec(node);
    if (hit) problems.push(`${file}: ${path}: "${hit[1]}" reads as generated copy`);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node))
      checkStrings(value, path ? `${path}.${key}` : key, file);
  }
}
for (const file of walk(join(root, 'packages/i18n/locales'))) {
  checkStrings(JSON.parse(readFileSync(file, 'utf8')), '', relative(root, file));
}

if (problems.length) {
  console.error(
    `Copy check failed (${problems.length}):\n${problems.map((p) => `  ${p}`).join('\n')}`,
  );
  process.exit(1);
}
console.warn('Copy check passed.');
