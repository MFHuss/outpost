// What a report can be about and the reasons offered for each (screen 10.1), as the web's
// report-button.tsx offers them.
import type { Schemas } from '@outpost/api-client';

export type ReportReason = Schemas['ReportBody']['reason'];
export type ReportTarget = Schemas['ReportBody']['targetType'];

const REASONS: readonly ReportReason[] = [
  'safety',
  'hate',
  'harassment',
  'fraud',
  'spam',
  'tag_misuse',
  'other',
];

/** "Shows someone who didn't agree" is for photos and events only: the API refuses it elsewhere. */
export function reasonsFor(target: ReportTarget): readonly ReportReason[] {
  return target === 'recap' || target === 'event' ? ['photo_consent', ...REASONS] : REASONS;
}
