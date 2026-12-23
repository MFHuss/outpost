import { MagnifyingGlass } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';

/**
 * A plain form, so it works without JavaScript. The filters already on go with it as hidden
 * fields. The field starts again when the address changes, so "Clear filters" empties it.
 */
export function SearchForm({
  id,
  q = '',
  keep,
  label,
  placeholder,
  className = '',
}: {
  id: string;
  q?: string;
  /** The other filters, by their name in the address. */
  keep: Record<string, string | undefined>;
  label: string;
  placeholder: string;
  className?: string;
}) {
  return (
    // Named, because the header has a search of its own.
    <form action="/explore" className={`gap-2 ${className}`} role="search" aria-label={label}>
      {Object.entries(keep).map(
        ([name, value]) => value && <input key={name} type="hidden" name={name} value={value} />,
      )}
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <input
        key={q}
        id={id}
        name="q"
        type="search"
        enterKeyHint="search"
        defaultValue={q}
        maxLength={100}
        placeholder={placeholder}
        className="min-h-11 w-full min-w-0 rounded-md border-[1.5px] border-border-strong bg-surface-raised px-4 text-base text-text placeholder:text-text-muted"
      />
      <Button type="submit" tone="secondary" aria-label={t('explore.search')}>
        <MagnifyingGlass aria-hidden className="size-5" />
      </Button>
    </form>
  );
}
