import type { PolicyStatus } from '@outpost/validation';
import { t } from '@outpost/i18n';
import { askKey, POLICY_PAGES, versionHref } from '@/lib/policy-ask';

/**
 * Links to the full text of the versions being asked about, with what changed for someone who
 * accepted an earlier one. They open in a new tab, so a half-filled form or the page the person
 * was going to is still there.
 */
export function PolicyLinks({ asks }: { asks: readonly PolicyStatus[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {asks.map((p) => (
        <li key={askKey(p)} className="flex flex-col">
          <a
            href={versionHref(p)}
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-11 items-center self-start font-semibold break-words text-accent-pressed underline underline-offset-4"
          >
            {t('policies.documentNewTab', {
              document: t(POLICY_PAGES[p.document].title),
              version: p.version,
            })}
          </a>
          {p.acceptedVersion && p.summary && (
            <p className="text-text">{t('policies.whatChanged', { summary: p.summary })}</p>
          )}
        </li>
      ))}
    </ul>
  );
}
