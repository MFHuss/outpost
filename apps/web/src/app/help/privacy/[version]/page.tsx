import { notFound } from 'next/navigation';
import { t } from '@outpost/i18n';
import { policyText } from '@/lib/policies';
import { PolicyPage } from '../../policy-page';

export const metadata = { title: t('legal.privacyTitle') };

/** One published version, so what someone agreed to stays readable. Anything else is a 404. */
export default async function VersionPage({ params }: { params: Promise<{ version: string }> }) {
  const text = policyText('privacy_notice', (await params).version);
  if (!text) notFound();
  return <PolicyPage title={t('legal.privacyTitle')} text={text} />;
}
