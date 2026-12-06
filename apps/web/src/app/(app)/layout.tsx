import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { hasSession } from '@/lib/api';

export default async function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell signedIn={await hasSession()}>{children}</AppShell>;
}
