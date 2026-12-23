'use client';

import { useCallback, useState, type ReactNode } from 'react';

/** A person's photo, or their initials when it can't be loaded (taken down, or no connection). */
export function AvatarPhoto({
  src,
  className,
  initials,
}: {
  src: string;
  className: string;
  initials: ReactNode;
}) {
  const [failed, setFailed] = useState<string>();
  // It can fail before this script runs, and that error is missed. Asking for it again brings
  // one we hear. Not "it is broken" straight away: a lazy photo further down can look the same.
  const look = useCallback(
    (img: HTMLImageElement | null) => {
      if (img?.complete && img.naturalWidth === 0) img.src = src;
    },
    [src],
  );
  if (failed === src) return initials;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- uploads come from our own CDN
    <img
      ref={look}
      loading="lazy"
      decoding="async"
      src={src}
      alt=""
      onError={() => setFailed(src)}
      className={className}
    />
  );
}
