import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { t } from '@outpost/i18n';
import { EventCard, type EventCardProps } from './event-card';
import { LinkButton } from './link-button';

// Sample content only. Real screens show real events. The clock is Wednesday, May 12, 2027.
const NOW = new Date('2027-05-12T10:00:00-06:00');
const PHOTO =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#8cc3ee"/><path d="M0 6l4-3 3 2 4-4 5 5v3H0z" fill="#2e6b3c"/></svg>',
  );
const seePlan = (
  <LinkButton href="#plan" tone="secondary">
    {t('planCard.seePlan')}
  </LinkButton>
);

const FRISBEE: EventCardProps = {
  title: 'After-work frisbee',
  href: '#frisbee',
  startsAt: '2027-05-14T18:00:00-06:00',
  place: 'Riley Park',
  host: { name: 'Dev Patel' },
  spots: { taken: 4, min: 1, max: 12, open: 8 },
  priceCents: null,
  coverUrl: PHOTO,
  now: NOW,
};
const SKI: EventCardProps = {
  ...FRISBEE,
  title: 'Ski day at Sunshine',
  href: '#ski',
  startsAt: '2027-05-15T07:00:00-06:00',
  place: 'Sunalta LRT station',
  host: { name: 'Sam Okafor' },
  spots: { taken: 6, min: 8, max: 11, open: 5 },
  priceCents: 3300,
  goNoGoAt: '2027-05-14T01:00:00Z',
};
const LONG: EventCardProps = {
  ...SKI,
  title: 'Glenmore Reservoir sunrise paddle and coffee at the Heritage Park dock afterwards',
  place: 'Glenmore Sailing School, the lower dock beside the boat house',
  host: { name: 'Gurpreet Kaur Sandhu-Wallace' },
};
const ARABIC: EventCardProps = { ...FRISBEE, title: 'أمسية قهوة وألعاب لوحية للعائلات' };
const FRIENDS = [
  'Maya Chen',
  'Tomás Reyes',
  'Adaeze Okafor',
  'Li Wei',
  'Rosa Tran',
  'Jo',
  'Layla Haddad',
  'Amara Osei',
].map((name) => ({ name }));

/** Every state a list can hold. Each variant shows the same ones. */
const STATES: Record<string, EventCardProps> = {
  'Free, a photo': { ...FRISBEE, tags: ['Come solo', 'Beginner friendly'] },
  'No photo': { ...FRISBEE, coverUrl: null, friendsGoing: FRIENDS.slice(0, 1) },
  'Hoping for more': { ...FRISBEE, spots: { taken: 4, min: 6, max: 12, open: 8 } },
  'Paid and short, with a button': { ...SKI, action: seePlan },
  'At its number': { ...SKI, spots: { taken: 8, min: 8, max: 11, open: 3 } },
  Confirmed: { ...SKI, stage: 'confirmed', spots: { taken: 9, min: 8, max: 11, open: 2 } },
  'Full, with a waitlist': { ...SKI, spots: { taken: 11, min: 8, max: 11, open: 0 } },
  'Full and free': { ...FRISBEE, spots: { taken: 12, min: 1, max: 12, open: 0 } },
  "You're in": {
    ...SKI,
    badge: { label: t('event.youreIn'), tone: 'success' },
    paymentNote: t('plans.pay_held'),
  },
  Hosting: { ...SKI, hosting: true, badge: { label: t('event.youreHosting'), tone: 'muted' } },
  Cancelled: { ...SKI, stage: 'closed', badge: { label: t('event.cancelled'), tone: 'muted' } },
  Ended: {
    ...FRISBEE,
    showDate: true,
    startsAt: '2027-05-01T18:00:00-06:00',
    stage: 'closed',
    badge: { label: t('plans.went'), tone: 'success' },
  },
  'A private place': { ...FRISBEE, coverUrl: null, place: 'Near Bridgeland', placePrivate: true },
  'A hidden place': { ...FRISBEE, coverUrl: null, place: null },
  'A community, and why': {
    ...FRISBEE,
    community: 'Bow River Run Club',
    friendsGoing: FRIENDS.slice(0, 3),
    reason: t('explore.popular'),
  },
  'Eight friends': { ...FRISBEE, friendsGoing: FRIENDS },
  'Long text': { ...LONG, coverUrl: null },
  'One long word': { ...FRISBEE, title: 'Donaudampfschifffahrtsgesellschaftskapitänstreffen' },
  Arabic: ARABIC,
  'With a note': {
    ...FRISBEE,
    note: { text: 'No teams, no score. We just throw.', by: 'Dev Patel' },
  },
  'A long note, no photo': {
    ...LONG,
    coverUrl: null,
    note: {
      text: 'Bring a dry bag and warm layers. We wait for everyone at the dock before we go.',
      by: 'Gurpreet Kaur Sandhu-Wallace',
    },
  },
};

const meta = {
  title: 'Events/EventCard',
  component: EventCard,
  args: FRISBEE,
} satisfies Meta<typeof EventCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Side by side, as wide as `width` allows. */
const sheet = (variant: EventCardProps['variant'], width: string): Story => ({
  render: () => (
    <ul className="flex flex-wrap items-start gap-x-6 gap-y-10">
      {Object.entries(STATES).map(([name, props]) => (
        <li key={name} className={`flex max-w-full flex-col gap-3 ${width}`}>
          <p className="border-b border-border text-xs text-text-muted">{name}</p>
          <EventCard {...props} variant={variant} />
        </li>
      ))}
    </ul>
  ),
});

export const Photo: Story = sheet('photo', 'w-[358px]');
export const PhotoAt320: Story = sheet('photo', 'w-[228px]');
export const PhotoDark: Story = { ...Photo, globals: { theme: 'dark' } };
export const Row: Story = sheet('row', 'w-[312px]');
export const RowAt320: Story = sheet('row', 'w-[228px]');
export const RowDark: Story = { ...Row, globals: { theme: 'dark' } };
export const Column: Story = sheet('column', 'w-[158px]');
export const ColumnDark: Story = { ...Column, globals: { theme: 'dark' } };
