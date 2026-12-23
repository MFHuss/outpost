import { t } from '@outpost/i18n';
import { PrivacyContact } from '@/components/legal-links';
import { env } from '@/lib/env';
import { policyText } from '@/lib/policies';
import { LegalDraft } from '../legal-draft';
import { PolicyPage } from '../policy-page';

export const metadata = { title: t('legal.privacyTitle') };

/** Screen 11.7, privacy notice: the newest published text (ADR 0052), a draft notice until there is one. */
export default function PrivacyPage() {
  const contact = <PrivacyContact email={env().PRIVACY_CONTACT_EMAIL} />;
  const text = policyText('privacy_notice');
  if (text) {
    return (
      <>
        <PolicyPage title={t('legal.privacyTitle')} text={text} />
        <div className="mt-6">{contact}</div>
      </>
    );
  }
  return <LegalDraft title={t('legal.privacyTitle')}>{contact}</LegalDraft>;
}
