import { t } from '@outpost/i18n';
import { LegalDraft } from '../legal-draft';

export const metadata = { title: t('legal.refundsTitle') };

/** Screen 11.7, refund policy. Draft until a lawyer has written it (SOC-APP-19). */
export default function RefundsPage() {
  return <LegalDraft title={t('legal.refundsTitle')} />;
}
