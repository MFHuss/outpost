#!/usr/bin/env node
// Removes packages from a `pnpm deploy` output that nothing needs once some
// dependencies are dropped. Used by apps/api/Dockerfile to take the Prisma CLI
// (a regular dependency of the API, needed only to run migrations) out of the
// runtime image.
//
// Usage: prune-pnpm-orphans.mjs NODE_MODULES_DIR NAME [NAME ...]
//
// NAME is a package name whose symlinks are ignored when working out what is
// still needed, for example `prisma`. That also cuts the peer-dependency link
// that @prisma/client keeps to it. The script removes the top-level link,
// follows the remaining links from the top level through pnpm's virtual store
// (node_modules/.pnpm), and deletes every store entry it never reached.
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';

const [nodeModules, ...dropped] = process.argv.slice(2);
if (!nodeModules || dropped.length === 0) {
  console.error('Usage: prune-pnpm-orphans.mjs NODE_MODULES_DIR NAME [NAME ...]');
  process.exit(2);
}
const root = realpathSync(nodeModules);
const store = join(root, '.pnpm');
const skip = new Set(dropped);

/** Entries of a node_modules directory as [name, path], with @scope/* flattened. */
function entries(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === '.pnpm' || name === '.bin' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (name.startsWith('@') && !lstatSync(full).isSymbolicLink()) {
      for (const inner of readdirSync(full)) out.push([`${name}/${inner}`, join(full, inner)]);
    } else {
      out.push([name, full]);
    }
  }
  return out;
}

/** The .pnpm/<entry> directory that a path inside the store belongs to. */
function storeEntry(real) {
  const rel = relative(store, real);
  if (rel.startsWith('..') || rel === '') return null;
  return join(store, rel.split(/[\/]/)[0]);
}

const kept = new Set();
const queue = [];
function visit(linkPath) {
  const real = realpathSync(linkPath);
  const entry = storeEntry(real);
  if (entry && !kept.has(entry)) {
    kept.add(entry);
    queue.push(entry);
  }
}

for (const [name, path] of entries(root)) {
  if (skip.has(name)) {
    rmSync(path, { recursive: true, force: true });
    continue;
  }
  if (lstatSync(path).isSymbolicLink()) visit(path);
}
while (queue.length > 0) {
  const entry = queue.pop();
  const inner = join(entry, 'node_modules');
  if (!existsSync(inner)) continue;
  for (const [name, path] of entries(inner)) {
    if (skip.has(name) || !lstatSync(path).isSymbolicLink()) continue;
    visit(path);
  }
}

let removed = 0;
for (const name of readdirSync(store)) {
  const full = join(store, name);
  if (name === 'node_modules' || kept.has(full)) continue;
  rmSync(full, { recursive: true, force: true });
  removed += 1;
}
// Dangling .bin links to removed packages.
const bin = join(root, '.bin');
if (existsSync(bin)) {
  for (const name of readdirSync(bin)) {
    if (!existsSync(join(bin, name))) rmSync(join(bin, name), { force: true });
  }
}
console.log(`Removed ${removed} package directories; kept ${kept.size}.`);
