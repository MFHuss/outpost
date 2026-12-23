import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { EmptyNote, PageTitle, Paper } from '@/components/surfaces';
import { currentMe, serverApi } from '@/lib/api';
import { listOrLeave } from '@/lib/found-or-throw';
import { cardProvider } from '@/lib/payments';
import { PaymentMethods } from './payment-methods';

export const metadata = { title: t('pay.methodsTitle') };

/** Screen 9.4: saved cards. */
export default async function PaymentMethodsPage() {
  const me = await currentMe();
  if (!me?.profile) redirect('/onboarding');
  const api = await serverApi();
  const [provider, answer] = await Promise.all([
    cardProvider(api),
    api.GET('/v1/me/payment-methods'),
  ]);
  const cards = provider ? listOrLeave(answer, 'your cards', '/you/settings/payment-methods') : [];
  return (
    <div className="flex flex-col gap-6">
      <PageTitle>{t('pay.methodsTitle')}</PageTitle>
      {provider ? (
        <Paper className="flex flex-col gap-4 p-5">
          <p className="text-sm text-text-muted">{t('pay.methodsHelp')}</p>
          <PaymentMethods cards={cards} provider={provider} />
        </Paper>
      ) : (
        <EmptyNote>{t('pay.paymentsOff')}</EmptyNote>
      )}
    </div>
  );
}
