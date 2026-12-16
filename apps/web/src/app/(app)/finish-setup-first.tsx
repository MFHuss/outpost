import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { finishSetupThenReturn, type SetupReturn } from './finish-setup';

/**
 * Shown instead of the Create event or New community form to someone who stopped
 * partway through sign-up: the API would refuse their Publish, so they finish
 * setting up first, before typing anything, and come back here (G007).
 */
export function FinishSetupFirst({ path }: { path: SetupReturn }) {
  return (
    <form action={finishSetupThenReturn.bind(null, path)} className="flex flex-col gap-3 py-6">
      <p className="text-text">{t('create.finishSetUpBody')}</p>
      <Button type="submit" size="lg" className="self-start">
        {t('create.finishSetUp')}
      </Button>
    </form>
  );
}
