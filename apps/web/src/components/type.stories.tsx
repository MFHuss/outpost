import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Paper } from './surfaces';

/**
 * One family for everything, Atkinson Hyperlegible Next (ADR 0062), and what Arabic and
 * Urdu fall back to.
 */
const meta = {
  title: 'Foundations/Type',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const LINE = 'Saturday skate at Bowness Park lagoon, 7:30 p.m. 6 of 8 in.';
const SIZES = [
  ['12', 'text-xs'],
  ['13', 'text-caption'],
  ['14', 'text-sm'],
  ['16', 'text-base'],
  ['19', 'text-lg'],
] as const;

export const Sizes: Story = {
  render: () => (
    <Paper className="flex max-w-3xl flex-col gap-3 p-5">
      <h1 className="text-2xl font-bold md:text-3xl">Ski day at Sunshine</h1>
      <h2 className="text-xl font-bold">What happens, in order</h2>
      <h3 className="text-lg font-bold">Board games and tea in Hillhurst</h3>
      <p className="text-sm font-bold text-signal">Saturday, May 15, 7:00 a.m.</p>
      {SIZES.map(([px, size]) => (
        <p key={px} className={`flex items-baseline gap-4 ${size}`}>
          <span className="w-8 shrink-0 text-xs text-text-muted">{px}</span>
          <span>{LINE}</span>
        </p>
      ))}
      <p className="font-bold">Il1 0O rn m 5S 8B. Count me in.</p>
    </Paper>
  ),
};

export const Dark: Story = { ...Sizes, globals: { theme: 'dark' } };

const SCRIPTS = [
  ['Arabic', 'ar', 'أمسية قهوة وألعاب لوحية للعائلات في بينريدج'],
  ['Urdu', 'ur', 'اتوار کی صبح نوز ہل پر سیر، سب خوش آمدید'],
] as const;

/** Arabic script falls back to Noto Naskh Arabic. */
export const ArabicAndUrdu: Story = {
  render: () => (
    <div className="flex max-w-3xl flex-col gap-6">
      {SCRIPTS.map(([name, lang, text]) => (
        <Paper as="section" key={lang} className="flex flex-col gap-3 p-5">
          <p className="text-sm font-bold text-text-muted">{name}</p>
          <h2 lang={lang} dir="rtl" className="text-2xl font-bold">
            {text}
          </h2>
          <p lang={lang} dir="rtl" className="text-base">
            {text}
          </p>
          <p lang={lang} dir="rtl" className="text-sm text-text-muted">
            {text}
          </p>
        </Paper>
      ))}
    </div>
  ),
};
