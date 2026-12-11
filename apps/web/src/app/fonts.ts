import {
  Atkinson_Hyperlegible_Next,
  Noto_Naskh_Arabic,
  Outfit,
  Shantell_Sans,
} from 'next/font/google';

// Corkboard type (ADR 0028). next/font self-hosts the files, so no request goes to Google.

/** Headings at 18px and up only: informal, marker-like, still legible. */
const shantell = Shantell_Sans({ subsets: ['latin'], variable: '--font-shantell' });

/** Body, labels, buttons and everything below 18px. Built for low-vision readers. */
const atkinson = Atkinson_Hyperlegible_Next({ subsets: ['latin'], variable: '--font-atkinson' });

/**
 * Arabic and Urdu titles and descriptions: neither face above has the glyphs. Not
 * preloaded, and the browser only downloads it when a page shows Arabic script.
 */
const naskh = Noto_Naskh_Arabic({
  subsets: ['arabic'],
  variable: '--font-naskh',
  preload: false,
});

/** The wordmark only. */
const outfit = Outfit({ subsets: ['latin'], weight: ['600'], variable: '--font-outfit' });

export const fontVariables = [shantell, atkinson, naskh, outfit].map((f) => f.variable).join(' ');
