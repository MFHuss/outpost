'use client';

import { useSyncExternalStore, type ReactNode } from 'react';

/**
 * Renders children only in the browser. For inputs whose text depends on the
 * runtime's ICU data (React Aria's time segments: Node and browsers disagree on
 * the space before "p.m."), which would otherwise fail hydration.
 */
export function ClientOnly({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  return mounted ? children : fallback;
}
