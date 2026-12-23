import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { EmptyNote, Note, PageTitle, Paper, Polaroid, SectionHeading } from './board';
import { Button } from './button';
import { chipStyles, tagStyles } from './chip-styles';
import { EventCard } from './event-card';

// Sample content only. Real screens show real events.
const PHOTO =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#8cc3ee"/><path d="M0 6l4-3 3 2 4-4 5 5v3H0z" fill="#2e6b3c"/></svg>',
  );

/** The pieces screens are made of (ADR 0062): flat cards on sand, photos, one yellow note. */
const meta = {
  title: 'Foundations/Surfaces',
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="mx-auto flex max-w-md flex-col gap-8 px-4 py-8">
        <Story />
      </div>
    ),
  ],
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: 'dark' } };

export const Screen: Story = {
  render: () => (
    <>
      <PageTitle kicker="Wednesday, May 12">Your week</PageTitle>
      <nav className="flex gap-2 overflow-x-auto p-1" aria-label="When">
        <a href="#any" className={chipStyles(true)} aria-current="true">
          Any time
        </a>
        <a href="#today" className={chipStyles()}>
          Today
        </a>
        <a href="#weekend" className={chipStyles()}>
          This weekend
        </a>
      </nav>
      <section className="flex flex-col gap-4" aria-labelledby="people">
        <SectionHeading id="people">From your people</SectionHeading>
        <EventCard
          href="#frisbee"
          title="After-work frisbee"
          startsAt={new Date('2027-05-14T18:00:00-06:00')}
          place="Riley Park"
          neighbourhood="Hillhurst"
          spots={{ taken: 4, min: 1, max: 12, open: 8 }}
          priceCents={null}
          tags={['Come solo']}
        />
      </section>
      <Paper tone="note" className="flex flex-col items-start gap-3 p-5">
        <p>Home fills up with your friends’ plans and your communities’ events.</p>
        <Button>Find communities</Button>
      </Paper>
      <EmptyNote>Nothing from your friends or communities coming up yet.</EmptyNote>
    </>
  ),
};
export const ScreenDark: Story = { ...Screen, ...dark };

/** A card, a hint from Outpost and a quiet slip. */
export const Papers: Story = {
  render: () => (
    <>
      <Paper>
        <p className="font-bold">Payment methods</p>
        <p className="text-text-muted">Visa ending 4242</p>
      </Paper>
      <Paper tone="note">Saturday is clear for you.</Paper>
      <Paper tone="slip">This plan has ended.</Paper>
    </>
  ),
};
export const PapersDark: Story = { ...Papers, ...dark };

/** Words a person wrote, with their name. Short, 80 characters, and Arabic. */
export const Notes: Story = {
  render: () => (
    <>
      <Note by="Sam">Green and blue runs. We wait at the lifts.</Note>
      <Note by="Dev">
        No teams, no score. We just throw. Look for the orange cones by the wading pool.
      </Note>
      <Note by="Layla">نلتقي عند المدخل الرئيسي، أحضروا سترة دافئة</Note>
    </>
  ),
};
export const NotesDark: Story = { ...Notes, ...dark };

export const Photo: Story = {
  render: () => (
    <>
      <Polaroid src={PHOTO} caption="The first run of the day" />
      <h1 className="text-2xl font-bold text-text">Ski day at Sunshine</h1>
      <ul className="flex gap-1.5">
        <li className={tagStyles}>Beginner friendly</li>
        <li className={tagStyles}>Come solo</li>
      </ul>
    </>
  ),
};

/** Off, chosen and focused (the third one takes focus when the story opens). */
export const Chips: Story = {
  render: () => (
    <div className="flex flex-wrap gap-2">
      <button type="button" aria-pressed="true" className={chipStyles(true)}>
        This weekend
      </button>
      <button type="button" aria-pressed="false" className={chipStyles()}>
        Free
      </button>
      <button type="button" aria-pressed="false" autoFocus className={chipStyles()}>
        Near me
      </button>
    </div>
  ),
};
export const ChipsDark: Story = { ...Chips, ...dark };
