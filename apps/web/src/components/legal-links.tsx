import Link from 'next/link';
import { t } from '@outpost/i18n';
import { LEGAL_PAGES } from '@/lib/legal';

/**
 * Links to the terms, privacy notice and refund policy (SOC-APP-19). A labelled nav, or a
 * plain list with `nav={false}` on a page whose footer already has one (two landmarks
 * with the same name can't be told apart).
 */
export function LegalLinks({ className = '', nav = true }: { className?: string; nav?: boolean }) {
  const Tag = nav ? 'nav' : 'div';
  return (
    <Tag aria-label={nav ? t('legal.label') : undefined} className={className}>
      <ul className="flex flex-wrap gap-x-4">
        {LEGAL_PAGES.map(({ href, title }) => (
          <li key={href}>
            <Link
              href={href}
              className="inline-flex min-h-11 items-center font-semibold text-text-muted underline underline-offset-4 hover:text-text"
            >
              {t(title)}
            </Link>
          </li>
        ))}
      </ul>
    </Tag>
  );
}

/** The privacy contact line, or nothing while no address is configured. */
export function PrivacyContact({ email }: { email: string | undefined }) {
  if (!email) return null;
  return (
    <p className="text-text">
      {t('legal.privacyContact')}{' '}
      <a
        href={`mailto:${email}`}
        className="font-semibold wrap-anywhere text-accent-pressed underline underline-offset-4"
      >
        {email}
      </a>
    </p>
  );
}
