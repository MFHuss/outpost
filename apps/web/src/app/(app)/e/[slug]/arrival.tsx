import { t } from '@outpost/i18n';
import { Note, Paper, SectionHeading } from '@/components/surfaces';

/**
 * "Coming on your own?": what happens on arrival, in the host's words. The API returns the note
 * only to people who may see the exact place, so with no note there is nothing here, not even a
 * hint that one exists.
 */
export function Arrival({
  note,
  hostName,
  upcoming,
}: {
  note: string | null | undefined;
  hostName: string;
  /** "Here is what happens when you get there" is only true of a plan still to come. */
  upcoming: boolean;
}) {
  if (!note) return null;
  return (
    <Paper
      as="section"
      tone="note"
      aria-labelledby="arrival"
      className="flex flex-col items-start gap-2 p-5 forced-colors:border"
    >
      <SectionHeading id="arrival">{t('eventPage.alone')}</SectionHeading>
      {upcoming && <p className="text-base text-text">{t('eventPage.aloneBody')}</p>}
      <div className="py-2">
        <Note wide by={t('eventPage.yourHost', { name: hostName })}>
          {note}
        </Note>
      </div>
    </Paper>
  );
}
