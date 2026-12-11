// The Outpost map style: Protomaps basemap layers in Trailhead's warm topo colours
// (tokens/map.json), reading the Calgary PMTiles extract and the self-hosted fonts
// and sprites from one CDN base URL (ADR 0024, ADR 0028).
//
//   node map/style.mjs https://tiles.example.com > style.json
//
// scripts/maps/publish-calgary-tiles.sh runs this after `pnpm --filter
// @outpost/design-tokens build`. The @protomaps/basemaps API (layers, namedFlavor)
// is UNVERIFIED beyond the installed version.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { layers, namedFlavor } from '@protomaps/basemaps';

/** The Protomaps flavor the overrides start from. Sprites are served for it too. */
export const BASE_FLAVOR = 'light';

export function loadFlavorOverrides() {
  return JSON.parse(readFileSync(new URL('../dist/map-flavor.json', import.meta.url), 'utf8'));
}

/**
 * @param {{ baseUrl: string, overrides?: Record<string, string>, lang?: string }} options
 *   baseUrl: where calgary.pmtiles, fonts/ and sprites/ live, without a trailing slash.
 */
export function buildStyle({ baseUrl, overrides = loadFlavorOverrides(), lang = 'en' }) {
  const base = baseUrl.replace(/\/+$/, '');
  const flavor = { ...namedFlavor(BASE_FLAVOR), ...overrides };
  return {
    version: 8,
    name: 'Outpost',
    glyphs: `${base}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${base}/sprites/v4/${BASE_FLAVOR}`,
    sources: {
      protomaps: {
        type: 'vector',
        url: `pmtiles://${base}/calgary.pmtiles`,
        attribution:
          '<a href="https://github.com/protomaps/basemaps">Protomaps</a> © <a href="https://openstreetmap.org">OpenStreetMap</a>',
      },
    },
    layers: layers('protomaps', flavor, { lang }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const baseUrl = process.argv[2];
  if (!baseUrl) {
    console.error('Usage: node map/style.mjs BASE_URL > style.json');
    process.exit(2);
  }
  process.stdout.write(JSON.stringify(buildStyle({ baseUrl })));
}
