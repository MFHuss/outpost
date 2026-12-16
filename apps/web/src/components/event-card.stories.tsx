import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { EventCard } from './event-card';

// Sample content only. Real screens show real events.
const meta = {
  title: 'Events/EventCard',
  component: EventCard,
  decorators: [
    (Story) => (
      <div className="w-96">
        <Story />
      </div>
    ),
  ],
  args: {
    title: 'Thursday pickup soccer',
    startsAt: new Date('2026-10-08T18:30:00-06:00'),
    place: 'Shouldice Athletic Park',
    neighbourhood: 'Montgomery',
    spots: { taken: 9, min: 10, max: 14, open: 5 },
    priceCents: 800,
    tags: ['Beginner friendly', 'Come solo'],
    friendsGoing: [{ name: 'Maya Chen' }, { name: 'Tomás Reyes' }],
    comingSolo: 3,
  },
} satisfies Meta<typeof EventCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NeedsOneMore: Story = {};

export const Happening: Story = {
  args: {
    title: 'Wheel-throwing for beginners',
    startsAt: new Date('2026-10-10T13:00:00-06:00'),
    place: 'Inglewood Pottery Studio',
    neighbourhood: 'Inglewood',
    spots: { taken: 6, min: 4, max: 8, open: 2 },
    priceCents: 4500,
    tags: ['Beginner friendly', 'Sober-friendly'],
    friendsGoing: [{ name: 'Adaeze Okafor' }],
    comingSolo: 2,
  },
};

export const FreeAndFull: Story = {
  args: {
    title: 'Punjabi-speaking walking group',
    startsAt: new Date('2026-10-11T09:00:00-06:00'),
    place: 'Prairie Winds Park',
    neighbourhood: 'Castleridge',
    spots: { taken: 20, min: 1, max: 20, open: 0 },
    priceCents: null,
    tags: ['Held in Punjabi', 'Family friendly', 'Wheelchair-accessible venue'],
    friendsGoing: [],
    comingSolo: undefined,
  },
};

/** A paid event shows the all-in price from the API, fee included. */
export const PaidAllIn: Story = {
  args: {
    title: 'Saturday morning pottery wheel night',
    startsAt: new Date('2026-12-19T10:00:00-07:00'),
    place: 'Inglewood Pottery Studio',
    neighbourhood: 'Inglewood',
    spots: { taken: 3, min: 4, max: 8, open: 5 },
    priceCents: 5175,
    currency: 'CAD',
    tags: ['Beginner friendly'],
    friendsGoing: [],
    comingSolo: 1,
  },
};

export const LongTitleNoFriends: Story = {
  args: {
    title: 'Glenmore Reservoir sunrise paddle and coffee at the Heritage Park dock afterwards',
    startsAt: new Date('2026-10-17T07:15:00-06:00'),
    place: 'Glenmore Sailing School',
    neighbourhood: 'Lakeview',
    spots: { taken: 1, min: 6, max: 12, open: 11 },
    priceCents: 2500,
    tags: [],
    friendsGoing: [],
    comingSolo: 1,
  },
};

export const NotPinned: Story = {
  args: { pinned: false },
};

export const Dark: Story = {
  globals: { theme: 'dark' },
  args: { badge: { label: "You're hosting", tone: 'accent' } },
};

// Shantell Sans and Atkinson Hyperlegible Next have no Arabic script, so these fall
// back to Noto Naskh Arabic (ADR 0028).
export const ArabicTitle: Story = {
  args: {
    title: 'أمسية قهوة وألعاب لوحية للعائلات',
    place: 'Village Square Leisure Centre',
    neighbourhood: 'Pineridge',
    tags: ['Held in Arabic', 'Family friendly'],
    friendsGoing: [{ name: 'Layla Haddad' }],
    comingSolo: 2,
  },
};

export const UrduTitle: Story = {
  args: {
    title: 'اتوار کی صبح نوز ہل پر سیر',
    place: 'Nose Hill Park, 14 Street entrance',
    neighbourhood: 'Brentwood',
    priceCents: null,
    spots: { taken: 5, min: 1, max: 10, open: 5 },
    tags: ['Held in Urdu', 'Come solo'],
    friendsGoing: [],
    comingSolo: 3,
  },
};
