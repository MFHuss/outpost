import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { hasSession } from '@/lib/api';

/** Public pages (9.9, 11.7): readable without signing in, with the app's nav when signed in. */
export default async function HelpLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell signedIn={await hasSession()} signInNext="/help">
      {children}
    </AppShell>
  );
}
