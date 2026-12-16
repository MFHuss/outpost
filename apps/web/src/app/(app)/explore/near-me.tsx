'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { NavigationArrow } from '@phosphor-icons/react';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';

/**
 * Asks the browser for a location only when pressed (location is optional,
 * screen 1.6). Coordinates are rounded to about 1 km before they leave the page.
 */
export function NearMe({ active }: { active: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [denied, setDenied] = useState(false);

  const go = (update: (p: URLSearchParams) => void) => {
    const next = new URLSearchParams(params);
    next.delete('cursor');
    update(next);
    router.push(`/explore?${next.toString()}`);
  };

  return (
    <div className="flex flex-col gap-2">
      <Button
        tone="secondary"
        aria-pressed={active}
        className={active ? 'border-accent text-accent-pressed' : ''}
        onPress={() => {
          if (active) {
            go((p) => {
              p.delete('lat');
              p.delete('lng');
            });
            return;
          }
          navigator.geolocation.getCurrentPosition(
            (pos) =>
              go((p) => {
                p.set('lat', pos.coords.latitude.toFixed(2));
                p.set('lng', pos.coords.longitude.toFixed(2));
              }),
            () => setDenied(true),
            { maximumAge: 10 * 60_000, timeout: 10_000 },
          );
        }}
      >
        <NavigationArrow aria-hidden weight={active ? 'fill' : 'regular'} className="size-5" />
        {active ? t('explore.nearMeOn', { km: 15 }) : t('explore.nearMe')}
      </Button>
      {/* A live region that is always in the accessibility tree (sr-only, never
          display:none), so the reason the button did nothing is announced; the
          visible copy is hidden from screen readers so it isn't read twice. */}
      <p role="status" className="sr-only">
        {denied ? t('explore.locationDenied') : ''}
      </p>
      {denied && (
        <p aria-hidden className="text-sm text-text-muted">
          {t('explore.locationDenied')}
        </p>
      )}
    </div>
  );
}
