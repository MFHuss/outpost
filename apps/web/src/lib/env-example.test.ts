import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const web = fileURLToPath(new URL('../..', import.meta.url));
const read = (path: string) => readFileSync(join(web, path), 'utf8');

/** Every NEXT_PUBLIC_ name the code reads. */
function publicNames(dir: string, found = new Set<string>()) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) publicNames(path, found);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      for (const m of readFileSync(path, 'utf8').matchAll(
        /process\.env\.(NEXT_PUBLIC_[A-Z0-9_]+)/g,
      ))
        found.add(m[1]!);
    }
  }
  return found;
}

describe('build-time variables are documented (G022)', () => {
  const names = [...publicNames(join(web, 'src'))];

  it('finds the Stripe publishable key among them', () => {
    expect(names).toContain('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY');
  });

  it('lists each one in .env.example', () => {
    const example = read('.env.example');
    for (const name of names) expect(example, name).toMatch(new RegExp(`^${name}=`, 'm'));
  });

  it('lists the Stripe key in the Vercel table in infra/README.md', () => {
    // The map style URL is not in that table: the deploy workflow passes it to the build.
    expect(read('../../infra/README.md')).toContain('| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` |');
  });
});
