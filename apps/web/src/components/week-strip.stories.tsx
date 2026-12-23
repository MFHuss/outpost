import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { buildWeek, stripDays, type WeekStripDay } from '@outpost/validation';
import { WeekStrip } from './week-strip';

// Sample content only. Wednesday, May 12, 2027.
const week = (marks: Partial<Record<number, Partial<WeekStripDay>>> = {}) =>
  stripDays(buildWeek({ yours: [], events: [], now: new Date('2027-05-12T10:00:00-06:00') })).map(
    (d, i) => ({ ...d, ...marks[i] }),
  );

const MARKS = {
  1: { in: 1, decisions: 1 },
  2: { people: 1 },
  3: { people: 2 },
  4: { decisions: 1 },
};

const meta = {
  title: 'Events/WeekStrip',
  component: WeekStrip,
  decorators: [
    (Story) => (
      <div className="w-[358px] max-w-full">
        <Story />
      </div>
    ),
  ],
  args: { days: week(MARKS) },
} satisfies Meta<typeof WeekStrip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Marks: Story = {};
export const NothingYet: Story = { args: { days: week() } };
/** On the create form. The chosen day keeps its mark. */
export const ChosenDay: Story = { args: { selected: '2027-05-15' } };
export const TodayChosen: Story = {
  args: { days: week({ 0: { in: 1 } }), selected: '2027-05-12' },
};
/** The content of a 320 px screen: the strip scrolls, a day stays 44 px. */
export const Narrow: Story = {
  decorators: [
    (Story) => (
      <div className="w-72">
        <Story />
      </div>
    ),
  ],
};
export const Dark: Story = { globals: { theme: 'dark' }, args: { selected: '2027-05-15' } };
