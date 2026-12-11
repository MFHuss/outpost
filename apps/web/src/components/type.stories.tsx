import type { Meta, StoryObj } from '@storybook/nextjs-vite';

/**
 * The check ADR 0028 asked for: Shantell Sans at small sizes, and what Arabic and
 * Urdu fall back to. Shantell is for headings at 18px and up; below that, and for
 * all body text, labels and controls, Atkinson Hyperlegible Next.
 */
const meta = {
  title: 'Foundations/Type',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const LINE = 'Saturday skate at Bowness Park lagoon, 7:30 pm. 6 of 8 in.';
const SIZES = [
  ['12px', 'text-xs'],
  ['14px', 'text-sm'],
  ['16px', 'text-base'],
  ['18px', 'text-lg'],
  ['22px', 'text-xl'],
  ['28px', 'text-2xl'],
] as const;

function Specimen({ face }: { face: 'heading' | 'body' }) {
  return (
    <section className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card">
      <p className="text-sm font-bold text-text-muted">
        {face === 'heading'
          ? 'Shantell Sans (headings, 18px and up)'
          : 'Atkinson Hyperlegible Next'}
      </p>
      {SIZES.map(([px, size]) => (
        <p key={px} className={`flex items-baseline gap-4 ${size}`}>
          <span className="w-12 shrink-0 font-body text-xs text-text-muted">{px}</span>
          <span className={face === 'heading' ? 'font-heading' : 'font-body'}>{LINE}</span>
        </p>
      ))}
      <p className="flex items-baseline gap-4 text-base">
        <span className="w-12 shrink-0 font-body text-xs text-text-muted">Bold</span>
        <span className={`font-bold ${face === 'heading' ? 'font-heading' : 'font-body'}`}>
          Il1 0O rn m 5S 8B. Count me in.
        </span>
      </p>
    </section>
  );
}

export const SmallSizes: Story = {
  render: () => (
    <div className="flex max-w-3xl flex-col gap-6">
      <Specimen face="heading" />
      <Specimen face="body" />
    </div>
  ),
};

const SCRIPTS = [
  ['Arabic', 'ar', 'أمسية قهوة وألعاب لوحية للعائلات في بينريدج'],
  ['Urdu', 'ur', 'اتوار کی صبح نوز ہل پر سیر، سب خوش آمدید'],
] as const;

/** Both faces fall back to Noto Naskh Arabic for Arabic script. */
export const ArabicAndUrdu: Story = {
  render: () => (
    <div className="flex max-w-3xl flex-col gap-6">
      {SCRIPTS.map(([name, lang, text]) => (
        <section key={lang} className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card">
          <p className="text-sm font-bold text-text-muted">{name}</p>
          <h2 lang={lang} dir="rtl" className="text-2xl font-semibold">
            {text}
          </h2>
          <p lang={lang} dir="rtl" className="text-base">
            {text}
          </p>
          <p lang={lang} dir="rtl" className="text-sm text-text-muted">
            {text}
          </p>
        </section>
      ))}
    </div>
  ),
};

export const Dark: Story = { ...SmallSizes, globals: { theme: 'dark' } };
