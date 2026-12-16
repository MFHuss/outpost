import Link from 'next/link';
import { t } from '@outpost/i18n';
import { LEGAL_PAGES } from '@/lib/legal';

/** Links to the terms, privacy notice and refund policy (SOC-APP-19). */
export function LegalLinks({ className = '' }: { className?: string }) {
  return (
    <nav aria-label={t('legal.label')} className={className}>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {LEGAL_PAGES.map(({ href, title }) => (
          <li key={href}>
            <Link
              href={href}
              className="font-semibold text-text-muted underline underline-offset-4 hover:text-text"
            >
              {t(title)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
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
        className="font-semibold text-accent-pressed underline underline-offset-4"
      >
        {email}
      </a>
    </p>
  );
}
