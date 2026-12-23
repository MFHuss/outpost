import { t } from '@outpost/i18n';

/** Signpost mark plus the Outfit wordmark. A placeholder until the final logo files exist. */
export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <svg aria-hidden viewBox="0 0 32 32" className="size-8" fill="none">
        <rect x="14.5" y="6" width="3" height="23" rx="1.5" fill="var(--color-text)" />
        <path d="M6 8h17l4 4-4 4H6z" fill="var(--color-brand)" />
        <path d="M26 17H9l-4 3.5L9 24h17z" fill="var(--color-accent)" />
      </svg>
      {/* In a header (a container): smaller at 320px, and at twice a phone's text size the mark
          stands alone. */}
      <span className="font-wordmark text-2xl font-semibold tracking-tight text-text @max-[22rem]:text-xl @max-[18rem]:sr-only">
        {t('brand.name')}
      </span>
    </span>
  );
}
