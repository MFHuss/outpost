import type { Metadata } from 'next';
import { Bricolage_Grotesque, DM_Sans, Outfit } from 'next/font/google';
import { t } from '@outpost/i18n';
import './globals.css';

const bricolage = Bricolage_Grotesque({ subsets: ['latin'], variable: '--font-bricolage' });
const dmSans = DM_Sans({ subsets: ['latin'], variable: '--font-dm-sans' });
const outfit = Outfit({ subsets: ['latin'], weight: ['600'], variable: '--font-outfit' });

export const metadata: Metadata = {
  title: { default: t('brand.name'), template: `%s · ${t('brand.name')}` },
  description: t('welcome.title'),
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-CA" className={`${bricolage.variable} ${dmSans.variable} ${outfit.variable}`}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
