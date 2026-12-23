import { t } from '@outpost/i18n';
import { NotFoundMessage } from '@/components/not-found-message';
import { Wordmark } from '@/components/wordmark';

export const metadata = { title: t('notFoundPage.title') };

/** An address no page answers to. It has no header, because it reads no session. */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pt-8 pb-10">
      <Wordmark />
      <div className="mt-16 sm:mt-24">
        <NotFoundMessage />
      </div>
    </main>
  );
}
