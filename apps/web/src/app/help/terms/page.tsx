import { t } from '@outpost/i18n';
import { policyText } from '@/lib/policies';
import { LegalDraft } from '../legal-draft';
import { PolicyPage } from '../policy-page';

export const metadata = { title: t('legal.termsTitle') };

/** Screen 11.7, terms of use: the newest published text (ADR 0052), a draft notice until there is one. */
export default function TermsPage() {
  const text = policyText('terms');
  if (text) return <PolicyPage title={t('legal.termsTitle')} text={text} />;
  return <LegalDraft title={t('legal.termsTitle')} />;
}
