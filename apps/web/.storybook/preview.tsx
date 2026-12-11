import type { Preview } from '@storybook/nextjs-vite';
import { fontVariables } from '../src/app/fonts';
import '../src/app/globals.css';

const preview: Preview = {
  parameters: {
    layout: 'centered',
    backgrounds: { disable: true },
    // Accessibility violations fail the story in CI (design-system.md, section 2).
    a11y: { test: 'error' },
  },
  globalTypes: {
    theme: {
      description: 'Light or dark tokens',
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'light' },
  decorators: [
    (Story, { globals }) => {
      const theme = globals.theme === 'dark' ? 'dark' : 'light';
      // The page background is the root's, so the root follows the toolbar too.
      if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme;
      return (
        <div data-theme={theme} className={`${fontVariables} bg-canvas p-6 font-body text-text`}>
          <Story />
        </div>
      );
    },
  ],
};

export default preview;
