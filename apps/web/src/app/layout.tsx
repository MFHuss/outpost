import type { Metadata } from 'next';
import { connection } from 'next/server';
import { t } from '@outpost/i18n';
import { fontVariables } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  title: { default: t('brand.name'), template: `%s · ${t('brand.name')}` },
  description: t('welcome.title'),
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Every page renders per request: the CSP script nonce (proxy.ts) changes each
  // time, and a prerendered page would have no nonce, so its scripts wouldn't run.
  await connection();
  return (
    <html lang="en-CA" className={fontVariables}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
