import { Atkinson_Hyperlegible_Next, Noto_Naskh_Arabic, Outfit } from 'next/font/google';

// One family for every heading and all text (ADR 0062). next/font self-hosts the files,
// so no request goes to Google.

/** Headings, body, labels and buttons. Built for low-vision readers. */
const atkinson = Atkinson_Hyperlegible_Next({ subsets: ['latin'], variable: '--font-atkinson' });

/**
 * Arabic and Urdu titles and descriptions: Atkinson has no glyphs for them. Not
 * preloaded, and the browser only downloads it when a page shows Arabic script.
 */
const naskh = Noto_Naskh_Arabic({
  subsets: ['arabic'],
  variable: '--font-naskh',
  preload: false,
});

/** The wordmark only. */
const outfit = Outfit({ subsets: ['latin'], weight: ['600'], variable: '--font-outfit' });

export const fontVariables = [atkinson, naskh, outfit].map((f) => f.variable).join(' ');
