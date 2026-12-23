/** The large photo at the top of a profile (7.1). Falls back to initials. */
export function ProfileAvatar({ name, avatarUrl }: { name: string; avatarUrl?: string | null }) {
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- uploads come from our own CDN
      <img src={avatarUrl} alt="" className="size-20 shrink-0 rounded-pill object-cover" />
    );
  }
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => [...part][0]!.toUpperCase())
    .join('');
  return (
    <span
      aria-hidden
      className="inline-flex size-20 shrink-0 items-center justify-center rounded-pill bg-signal-surface text-2xl font-bold text-on-signal-surface forced-colors:border"
    >
      {initials}
    </span>
  );
}
