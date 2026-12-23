import { t } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { policyRecord } from '@/lib/policies';
import { askKey, POLICY_PAGES } from '@/lib/policy-ask';
import { PolicyRecordPanel } from './policy-record-panel';

/** What the person agreed to and when, and what still waits. Nothing while nothing is published. */
export async function PolicyRecord() {
  const record = await policyRecord();
  if (!record || (!record.history.length && !record.asks.length)) return null;
  const rows = record.history.map((h) => ({
    key: askKey(h),
    text: t('policies.recordRow', {
      document: t(POLICY_PAGES[h.document].title),
      version: h.version,
      date: formatInZone(new Date(h.acceptedAt), 'America/Edmonton', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }),
    }),
  }));
  return <PolicyRecordPanel asks={record.asks} rows={rows} />;
}
