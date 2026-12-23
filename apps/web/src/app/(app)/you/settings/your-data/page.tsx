import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { EmptyNote, PageTitle, Paper, SectionHeading } from '@/components/surfaces';
import { tagStyles } from '@/components/chip-styles';
import { currentMe, serverApi } from '@/lib/api';
import { exportScreen } from '@/lib/data-export';
import { YourDataPanel } from './your-data-panel';

export const metadata = { title: t('yourData.title') };

/**
 * Screen 9.10 (ADR 0051): what a copy of your data holds, asking for one, and the
 * download. The ready email, the inbox and the push all link here. What the file holds
 * and leaves out comes from the API, in the file's own sentences.
 */
export default async function YourDataPage() {
  const me = await currentMe();
  if (!me?.profile) redirect('/onboarding');
  const api = await serverApi();
  const { data: state } = await api.GET('/v1/me/data-export');
  if (!state) throw new Error('Could not load the data export state');
  const screen = exportScreen(state);

  if (screen.kind === 'unavailable') {
    return (
      <div className="flex flex-col gap-6">
        <PageTitle>{t('yourData.title')}</PageTitle>
        <EmptyNote>{t('yourData.unavailable')}</EmptyNote>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle>{t('yourData.title')}</PageTitle>

      <Paper className="flex flex-col gap-4 p-5">
        <p className="text-text">{t('yourData.intro')}</p>
        <p className="text-sm text-text-muted">{t('yourData.twoFiles')}</p>
        <YourDataPanel screen={screen} privateAddressCount={state.privateAddressCount} />
      </Paper>

      <section className="flex flex-col gap-3" aria-labelledby="in-file">
        <SectionHeading id="in-file">{t('yourData.inFile')}</SectionHeading>
        <Paper className="flex flex-col gap-3 p-5">
          <ul className="flex flex-wrap gap-2">
            {state.contents.sections.map((s) => (
              <li key={s} className={tagStyles}>
                {s}
              </li>
            ))}
          </ul>
          <p className="text-sm text-text-muted">{t('yourData.othersNote')}</p>
        </Paper>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="not-in-file">
        <SectionHeading id="not-in-file">{t('yourData.notInFile')}</SectionHeading>
        <Paper as="ul" className="flex list-disc flex-col gap-2 py-5 pr-5 pl-9">
          {state.contents.notIncluded.map((s) => (
            <li key={s} className="text-sm text-text">
              {s}
            </li>
          ))}
        </Paper>
      </section>
    </div>
  );
}
