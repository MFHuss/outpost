'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import 'maplibre-gl/dist/maplibre-gl.css';
import { t } from '@outpost/i18n';

export interface MapEvent {
  slug: string;
  title: string;
  lat: number;
  lng: number;
}

/** Downtown Calgary. */
const CENTRE: [number, number] = [-114.0719, 51.0447];

/**
 * Screen 3.5. Only rendered when a map style is configured (NEXT_PUBLIC_MAP_STYLE_URL);
 * without one, Explore groups events by area instead of showing a fake map.
 * MapLibre loads in the browser only, on demand, so other pages don't pay for it.
 *
 * Vendor behaviour below is UNVERIFIED against the MapLibre and PMTiles docs for the
 * installed versions: GeoJSON clustering options, `addProtocol` with the PMTiles
 * `Protocol().tile` handler, and that symbol layers need the style to define `glyphs`.
 */
export function EventMap({ events, styleUrl }: { events: MapEvent[]; styleUrl: string }) {
  const container = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};

    void (async () => {
      const [maplibre, { Protocol }] = await Promise.all([
        import('maplibre-gl'),
        import('pmtiles'),
      ]);
      if (disposed || !container.current) return;
      // Copied there by scripts/copy-maplibre-worker.mjs.
      maplibre.setWorkerUrl('/maplibre/maplibre-gl-worker.mjs');
      // Self-hosted Protomaps tiles use pmtiles:// sources (design-system.md).
      maplibre.addProtocol('pmtiles', new Protocol().tile);

      const map = new maplibre.Map({
        container: container.current,
        style: styleUrl,
        center: CENTRE,
        zoom: 10.5,
        cooperativeGestures: true,
      });
      map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
      cleanup = () => map.remove();

      map.on('load', () => {
        map.addSource('events', {
          type: 'geojson',
          cluster: true,
          clusterRadius: 40,
          clusterMaxZoom: 14,
          data: {
            type: 'FeatureCollection',
            features: events.map((e) => ({
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [e.lng, e.lat] },
              properties: { slug: e.slug, title: e.title },
            })),
          },
        });
        // Brand colours are read from the design tokens so the pins match the app.
        const css = getComputedStyle(document.documentElement);
        const accent = css.getPropertyValue('--color-accent').trim() || '#c2410c';
        const ring = css.getPropertyValue('--color-surface').trim() || '#ffffff';

        map.addLayer({
          id: 'clusters',
          type: 'circle',
          source: 'events',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': accent,
            'circle-radius': ['step', ['get', 'point_count'], 16, 5, 20, 20, 26],
            'circle-stroke-width': 3,
            'circle-stroke-color': ring,
          },
        });
        if (map.getStyle().glyphs) {
          map.addLayer({
            id: 'cluster-count',
            type: 'symbol',
            source: 'events',
            filter: ['has', 'point_count'],
            layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 13 },
            paint: { 'text-color': ring },
          });
        }
        map.addLayer({
          id: 'pins',
          type: 'circle',
          source: 'events',
          filter: ['!', ['has', 'point_count']],
          paint: {
            'circle-color': accent,
            'circle-radius': 9,
            'circle-stroke-width': 3,
            'circle-stroke-color': ring,
          },
        });

        map.on('click', 'clusters', (e) => {
          const feature = e.features?.[0];
          const id = feature?.properties?.cluster_id as number | undefined;
          if (!feature || id === undefined || feature.geometry.type !== 'Point') return;
          const centre = feature.geometry.coordinates as [number, number];
          const source = map.getSource('events') as import('maplibre-gl').GeoJSONSource;
          void source
            .getClusterExpansionZoom(id)
            .then((zoom) => map.easeTo({ center: centre, zoom }));
        });
        map.on('click', 'pins', (e) => {
          const slug = e.features?.[0]?.properties?.slug as string | undefined;
          if (slug) router.push(`/e/${slug}`);
        });
        for (const layer of ['clusters', 'pins']) {
          map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
          map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
        }

        if (events.length) {
          const bounds = new maplibre.LngLatBounds();
          for (const e of events) bounds.extend([e.lng, e.lat]);
          map.fitBounds(bounds, { padding: 48, maxZoom: 14, duration: 0 });
        }
      });
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, [events, styleUrl, router]);

  // The list below the map carries the same events, so the map is a visual extra.
  return (
    <div
      ref={container}
      role="region"
      aria-label={t('explore.mapLabel')}
      className="h-[60vh] min-h-80 w-full overflow-hidden rounded-lg bg-surface-muted shadow-card"
    />
  );
}
