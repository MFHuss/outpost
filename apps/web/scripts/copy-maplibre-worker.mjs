// MapLibre 6 runs a module worker from files next to its own. The Next.js bundler
// doesn't keep them there, so they are copied into public/ and the map points at
// them (explore/event-map.tsx). Serving them ourselves also satisfies the CSP.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(
  dirname(createRequire(import.meta.url).resolve('maplibre-gl/package.json')),
  'dist',
);
const target = fileURLToPath(new URL('../public/maplibre/', import.meta.url));

mkdirSync(target, { recursive: true });
for (const file of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) {
  copyFileSync(join(dist, file), join(target, file));
}
