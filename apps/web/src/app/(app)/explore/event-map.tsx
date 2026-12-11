'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import 'maplibre-gl/dist/maplibre-gl.css';
import { t } from '@outpost/i18n';
import { loadMaplibre, pinColours, pushPinLayers } from '@/components/map/maplibre';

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
 * Vendor behaviour below is UNVERIFIED against the MapLibre docs for the installed
 * version: GeoJSON clustering options, and that symbol layers need the style to
 * define `glyphs`.
 */
export function EventMap({ events, styleUrl }: { events: MapEvent[]; styleUrl: string }) {
  const container = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};

    void (async () => {
      const maplibre = await loadMaplibre();
      if (disposed || !container.current) return;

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
        // Colours come from the design tokens, so the map follows the app and dark mode.
        const colours = pinColours();

        // A cluster is a stack of flyers: an ink disc with the count on it.
        map.addLayer({
          id: 'clusters',
          type: 'circle',
          source: 'events',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': colours.inverse,
            'circle-radius': ['step', ['get', 'point_count'], 16, 5, 20, 20, 26],
            'circle-stroke-width': 3,
            'circle-stroke-color': colours.ring,
          },
        });
        if (map.getStyle().glyphs) {
          map.addLayer({
            id: 'cluster-count',
            type: 'symbol',
            source: 'events',
            filter: ['has', 'point_count'],
            layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 13 },
            paint: { 'text-color': colours.onInverse },
          });
        }
        // Single events are push pins in pin red (ADR 0028).
        for (const layer of pushPinLayers('events', ['!', ['has', 'point_count']])) {
          map.addLayer(layer);
        }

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
        map.on('click', 'events-pins', (e) => {
          const slug = e.features?.[0]?.properties?.slug as string | undefined;
          if (slug) router.push(`/e/${slug}`);
        });
        for (const layer of ['clusters', 'events-pins']) {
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
      className="h-[60vh] min-h-80 w-full overflow-hidden rounded-hand border-4 border-surface bg-surface-muted shadow-card"
    />
  );
}
