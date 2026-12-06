import type { Preview } from '@storybook/nextjs-vite';
import { Bricolage_Grotesque, DM_Sans, Outfit } from 'next/font/google';
import '../src/app/globals.css';

const bricolage = Bricolage_Grotesque({ subsets: ['latin'], variable: '--font-bricolage' });
const dmSans = DM_Sans({ subsets: ['latin'], variable: '--font-dm-sans' });
const outfit = Outfit({ subsets: ['latin'], weight: ['600'], variable: '--font-outfit' });

const preview: Preview = {
  parameters: {
    layout: 'centered',
    backgrounds: { disable: true },
    // Accessibility violations fail the story in CI (design-system.md, section 2).
    a11y: { test: 'error' },
  },
  decorators: [
    (Story) => (
      <div
        className={`${bricolage.variable} ${dmSans.variable} ${outfit.variable} bg-canvas p-6 font-body text-text`}
      >
        <Story />
      </div>
    ),
  ],
};

export default preview;
