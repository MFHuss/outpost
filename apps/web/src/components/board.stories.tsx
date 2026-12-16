import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { EmptyNote, PageTitle, Paper, Polaroid, SectionHeading } from './board';
import { Button } from './button';
import { chipStyles, tagStyles } from './chip-styles';
import { EventCard } from './event-card';

// Sample content only. Real screens show real events.
const PHOTO =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#8cc3ee"/><path d="M0 6l4-3 3 2 4-4 5 5v3H0z" fill="#2e6b3c"/></svg>',
  );

/**
 * How a screen is put together on the board (ADR 0028): a page title in marker,
 * section headings over a dashed rule, straight paper for anything with controls,
 * and tilt and fasteners only on cards and photos.
 */
const meta = {
  title: 'Foundations/Board',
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

export const Screen: Story = {
  render: () => (
    <>
      <PageTitle kicker="Sunday, December 13">Hi, Priya</PageTitle>
      <nav className="flex gap-2 overflow-x-auto" aria-label="When">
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
        <h3 className="self-start rounded-sm bg-surface-muted px-2.5 py-0.5 text-lg font-bold text-text">
          Sunday, December 13
        </h3>
        <div className="pt-2">
          <EventCard
            href="#skate"
            title="Sunday skate on the lagoon"
            startsAt={new Date('2026-12-13T14:00:00-07:00')}
            place="Bowness Park"
            neighbourhood="Bowness"
            spots={{ taken: 5, min: 1, max: 10, open: 5 }}
            priceCents={null}
            tags={['Come solo']}
          />
        </div>
      </section>
      <Paper tone="note" className="flex flex-col gap-3 p-5">
        <p>Home fills up with your friends’ plans and your communities’ events.</p>
        <div className="flex gap-2">
          <Button>Find communities</Button>
        </div>
      </Paper>
      <EmptyNote>Nothing from your friends or communities coming up yet.</EmptyNote>
    </>
  ),
};

export const Flyer: Story = {
  render: () => (
    <>
      <Polaroid src={PHOTO} pinKey="/e/vinyl-swap" className="mx-2 mt-2" />
      <Paper as="section" className="flex flex-col gap-6 p-5">
        <h1 className="text-3xl leading-tight font-bold text-text">Vinyl swap in Inglewood</h1>
        <p className="text-text-muted">Hosted by Dev Patel</p>
        <ul className="flex gap-2">
          <li className={tagStyles}>Music</li>
          <li className={tagStyles}>Come solo</li>
        </ul>
      </Paper>
      <SectionHeading>About</SectionHeading>
      <p>Bring up to ten records to trade. Tables at the back of the café.</p>
    </>
  ),
};
