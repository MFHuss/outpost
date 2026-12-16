'use client';

import { useEffect, useRef } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import { loadMaplibre, pushPinLayers } from './maplibre';

/**
 * A small, still map with one push pin where a public event is. Only for public
 * places (ADR 0023: a private place's coordinates never reach the page) and only
 * when a map style is configured. The text address and "Open in maps" link beside
 * it carry the same information, so the map picture is hidden from assistive tech
 * (its attribution is not).
 */
export function EventLocationMap({
  styleUrl,
  lat,
  lng,
}: {
  styleUrl: string;
  lat: number;
  lng: number;
}) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};

    void (async () => {
      const maplibre = await loadMaplibre();
      if (disposed || !container.current) return;
      const map = new maplibre.Map({
        container: container.current,
        style: styleUrl,
        center: [lng, lat],
        zoom: 14.5,
        interactive: false,
        attributionControl: { compact: true },
      });
      cleanup = () => map.remove();
      // Hide only the picture. The attribution control stays reachable and
      // readable: it is focusable, so hiding it would leave a silent tab stop.
      map.getCanvasContainer().setAttribute('aria-hidden', 'true');
      map.on('load', () => {
        map.addSource('place', {
          type: 'geojson',
          data: { type: 'Point', coordinates: [lng, lat] },
        });
        for (const layer of pushPinLayers('place')) map.addLayer(layer);
      });
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, [styleUrl, lat, lng]);

  return (
    <div ref={container} className="h-44 w-full overflow-hidden rounded-sm bg-surface-muted" />
  );
}
