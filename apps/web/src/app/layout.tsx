import type { Metadata } from 'next';
import { t } from '@outpost/i18n';
import { fontVariables } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  title: { default: t('brand.name'), template: `%s · ${t('brand.name')}` },
  description: t('welcome.title'),
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-CA" className={fontVariables}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
