// Full class names so Tailwind sees them. Tilt only under motion-safe: with reduced
// motion a card stays straight and still (ADR 0028).
const TILTS = [
  'motion-safe:rotate-(--rotate-card-1)',
  'motion-safe:rotate-(--rotate-card-2)',
  'motion-safe:rotate-(--rotate-card-3)',
  'motion-safe:rotate-(--rotate-card-4)',
];

/**
 * How a card is pinned to the board. The same key always gets the same tilt and
 * fastener, on the server and in the browser and between visits. Only for cards
 * and photos: never for text blocks, controls or panels that hold controls.
 */
export function pinning(key: string) {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return { tilt: TILTS[hash % TILTS.length]!, tape: (hash >> 3) % 3 !== 0 };
}

/** Washi tape or a push pin holding a card to the board. Decoration only. */
export function Fastener({ tape }: { tape: boolean }) {
  return tape ? (
    <span
      aria-hidden
      className="pointer-events-none absolute -top-2.5 left-1/2 z-10 h-5 w-20 -translate-x-1/2 -rotate-3 bg-tape"
    />
  ) : (
    <span
      aria-hidden
      className="pointer-events-none absolute -top-1.5 left-1/2 z-10 size-4 -translate-x-1/2 rounded-pill bg-pin shadow-card ring-2 ring-surface"
    />
  );
}
