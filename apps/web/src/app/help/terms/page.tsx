import { t } from '@outpost/i18n';
import { LegalDraft } from '../legal-draft';

export const metadata = { title: t('legal.termsTitle') };

/** Screen 11.7, terms of use. Draft until a lawyer has written it (SOC-APP-19). */
export default function TermsPage() {
  return <LegalDraft title={t('legal.termsTitle')} />;
}
