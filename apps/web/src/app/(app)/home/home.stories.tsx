import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { buildWeek } from '@outpost/validation';
import { Agenda, Picks } from './agenda';
import { Board } from './board';
import * as S from './sample';

// Sample content only (sample.ts). The page itself needs the server; these are its parts.
const daysOf = (home = S.FULL) =>
  buildWeek({ yours: home.yours, events: home.events, now: S.NOW }).days;

const phone = [
  (Story: React.ComponentType) => (
    <div className="w-[358px] max-w-full">
      <Story />
    </div>
  ),
];

const meta = {
  title: 'Home/Your week',
  component: Agenda,
  args: { days: daysOf(), join: async () => {}, now: S.NOW },
} satisfies Meta<typeof Agenda>;

export default meta;
type Story = StoryObj<typeof meta>;

export const List: Story = { decorators: phone };
export const ListDark: Story = { decorators: phone, globals: { theme: 'dark' } };
export const ListEmpty: Story = { decorators: phone, args: { days: daysOf(S.home()) } };

const busy = daysOf(
  S.home({
    yours: [
      S.games,
      S.plan('Pottery for beginners', '2027-05-13T12:00:00-06:00', {
        viewer: { role: 'participant', participationStatus: 'requested' },
      }),
      S.plan('Potluck on the ridge', '2027-05-13T17:00:00-06:00', {
        viewer: { role: 'host', participationStatus: null },
      }),
    ],
    events: [
      S.ski,
      S.plan(
        'A long walk from Edworthy Park to Bowness and back with a stop for pie and tea',
        '2027-05-13T10:30:00-06:00',
      ),
      S.plan('Chess in the park', '2027-05-13T14:00:00-06:00'),
      S.plan('لقاء القهوة والمحادثة', '2027-05-13T16:00:00-06:00'),
    ],
  }),
);
export const ListBusyDay: Story = { decorators: phone, args: { days: busy } };

/** For a window of 1280 px and up. */
export const Columns: Story = { render: (args) => <Board {...args} /> };
export const ColumnsBusyDay: Story = { ...Columns, args: { days: busy } };
export const ColumnsDark: Story = { ...Columns, globals: { theme: 'dark' } };

/** A new person's first plans, from Explore. */
export const FirstPlans: Story = {
  decorators: phone,
  args: { days: daysOf(S.home({ events: [S.frisbee, S.run] })).filter((d) => d.people.length) },
  render: (args) => (
    <Picks
      {...args}
      reasons={
        new Map([
          [S.frisbee.id, 'for_you'],
          [S.run.id, 'popular'],
        ])
      }
    />
  ),
};
