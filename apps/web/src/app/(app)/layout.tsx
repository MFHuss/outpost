import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { PolicyGate } from '@/components/policy-gate';
import { hasSession } from '@/lib/api';
import { policyAsks } from '@/lib/policies';

export default async function AppLayout({ children }: { children: ReactNode }) {
  // Null while no policy is published: the page is drawn as it always was (ADR 0052).
  const asks = await policyAsks();
  return (
    <AppShell signedIn={await hasSession()}>
      {asks ? <PolicyGate asks={asks}>{children}</PolicyGate> : children}
    </AppShell>
  );
}
