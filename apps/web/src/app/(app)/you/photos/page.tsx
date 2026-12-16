import type { Metadata } from 'next';
import { t, tDynamic } from '@outpost/i18n';
import { PageTitle } from '@/components/board';
import { MyRecaps } from '@/components/recaps/my-recaps';
import { errorKey, serverApi } from '@/lib/api';

export const metadata: Metadata = { title: t('recap.yourPhotos'), robots: { index: false } };
export const dynamic = 'force-dynamic';

/** The photos you added to events, in every state (ADR 0050). */
export default async function YourPhotosPage() {
  const api = await serverApi();
  const { data, error } = await api.GET('/v1/me/recaps');
  return (
    <div className="flex flex-col gap-6">
      <PageTitle>{t('recap.yourPhotos')}</PageTitle>
      {data ? (
        <MyRecaps items={data.items} />
      ) : (
        <p className="text-text">{tDynamic(errorKey(error))}</p>
      )}
    </div>
  );
}
