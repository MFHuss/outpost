// The generated map style must be valid MapLibre style JSON that reads the
// self-hosted PMTiles extract (ADR 0024) and uses the map tokens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { buildStyle, loadFlavorOverrides } from '../map/style.mjs';

const style = buildStyle({ baseUrl: 'https://tiles.example.com/' });

test('the style passes the MapLibre style spec', () => {
  const errors = validateStyleMin(style).map((e) => e.message);
  assert.deepEqual(errors, []);
});

test('tiles, fonts and sprites all come from the one CDN', () => {
  assert.equal(style.sources.protomaps.url, 'pmtiles://https://tiles.example.com/calgary.pmtiles');
  assert.equal(style.glyphs, 'https://tiles.example.com/fonts/{fontstack}/{range}.pbf');
  assert.equal(style.sprite, 'https://tiles.example.com/sprites/v4/light');
  assert.match(style.sources.protomaps.attribution, /OpenStreetMap/);
});

test('the map uses the token colours', () => {
  const overrides = loadFlavorOverrides();
  const background = style.layers.find((l) => l.type === 'background');
  assert.equal(background.paint['background-color'], overrides.background);
  const water = style.layers.find((l) => l.id === 'water');
  assert.equal(water.paint['fill-color'], overrides.water);
});
