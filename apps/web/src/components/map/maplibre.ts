import type { CircleLayerSpecification, FilterSpecification } from 'maplibre-gl';
import { tokens } from '@outpost/design-tokens';

let ready: Promise<typeof import('maplibre-gl')> | undefined;

/**
 * Loads MapLibre in the browser, once, with the self-hosted worker and the
 * pmtiles:// protocol registered (ADR 0024). Explore and the event page share it,
 * so the protocol is never added twice.
 *
 * UNVERIFIED against the maplibre-gl 6 and pmtiles 4 docs: `setWorkerUrl`, and
 * `addProtocol` with the PMTiles `Protocol().tile` handler.
 */
export function loadMaplibre() {
  ready ??= Promise.all([import('maplibre-gl'), import('pmtiles')]).then(
    ([maplibre, { Protocol }]) => {
      // Copied there by scripts/copy-maplibre-worker.mjs.
      maplibre.setWorkerUrl('/maplibre/maplibre-gl-worker.mjs');
      maplibre.addProtocol('pmtiles', new Protocol().tile);
      return maplibre;
    },
  );
  return ready;
}

const role = tokens.role as Record<string, string>;

/**
 * Colours for pins, read from the page's CSS variables so they follow dark mode,
 * with the light tokens as the fallback.
 */
export function pinColours() {
  const css = getComputedStyle(document.documentElement);
  const read = (name: string) => css.getPropertyValue(`--color-${name}`).trim() || role[name]!;
  return {
    pin: read('brand'),
    ring: read('surface'),
    inverse: read('inverse'),
    onInverse: read('on-inverse'),
  };
}

/**
 * Push pins as two circle layers: the red head with a paper ring, and a small
 * paper glint up and to the left so it reads as a pin, not a dot.
 */
export function pushPinLayers(
  source: string,
  filter?: FilterSpecification,
): CircleLayerSpecification[] {
  const c = pinColours();
  return [
    {
      id: `${source}-pins`,
      type: 'circle',
      source,
      ...(filter && { filter }),
      paint: {
        'circle-color': c.pin,
        'circle-radius': 9,
        'circle-stroke-width': 2.5,
        'circle-stroke-color': c.ring,
        'circle-translate': [1.5, 1.5],
      },
    },
    {
      id: `${source}-pin-glint`,
      type: 'circle',
      source,
      ...(filter && { filter }),
      paint: {
        'circle-color': c.ring,
        'circle-opacity': 0.85,
        'circle-radius': 2.5,
        'circle-translate': [-1.5, -1.5],
      },
    },
  ];
}
