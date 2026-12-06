#!/usr/bin/env node
// Writes every locale string to .vale-out/<locale>.md, one paragraph per key, so
// Vale can lint UI copy (it does not read JSON values on its own).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const localesDir = join(root, 'packages/i18n/locales');
const outDir = join(root, '.vale-out');
mkdirSync(outDir, { recursive: true });

function* strings(node, path = '') {
  if (typeof node === 'string') yield [path, node];
  else for (const [k, v] of Object.entries(node)) yield* strings(v, path ? `${path}.${k}` : k);
}

for (const file of readdirSync(localesDir).filter((f) => f.endsWith('.json'))) {
  const data = JSON.parse(readFileSync(join(localesDir, file), 'utf8'));
  const body = [...strings(data)].map(([key, text]) => `<!-- ${key} -->\n\n${text}\n`).join('\n');
  writeFileSync(join(outDir, file.replace(/\.json$/, '.md')), body);
}
console.warn(`Extracted locale strings to ${outDir}`);
