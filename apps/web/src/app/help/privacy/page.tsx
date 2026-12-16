import { t } from '@outpost/i18n';
import { PrivacyContact } from '@/components/legal-links';
import { env } from '@/lib/env';
import { LegalDraft } from '../legal-draft';

export const metadata = { title: t('legal.privacyTitle') };

/** Screen 11.7, privacy notice. Draft until a lawyer has written it (SOC-APP-19). */
export default function PrivacyPage() {
  return (
    <LegalDraft title={t('legal.privacyTitle')}>
      <PrivacyContact email={env().PRIVACY_CONTACT_EMAIL} />
    </LegalDraft>
  );
}
