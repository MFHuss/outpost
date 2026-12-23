import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Paper } from './surfaces';
import { SpotsBar } from './spots-bar';

const meta = {
  title: 'Events/SpotsBar',
  component: SpotsBar,
  decorators: [
    (Story) => (
      <Paper className="w-80 p-4">
        <Story />
      </Paper>
    ),
  ],
} satisfies Meta<typeof SpotsBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = { args: { taken: 0, min: 6, max: 8, open: 8 } };
export const TwoMoreNeeded: Story = { args: { taken: 4, min: 6, max: 8, open: 4 } };
/** At its minimum. */
export const Happening: Story = { args: { taken: 6, min: 6, max: 8, open: 2 } };
export const Full: Story = { args: { taken: 8, min: 6, max: 8, open: 0 } };
/** The last spot is offered to someone on the waitlist: nobody else can take it. */
export const LastSpotOffered: Story = { args: { taken: 7, min: 6, max: 8, open: 0 } };
export const Closed: Story = { args: { taken: 7, min: 6, max: 8, open: 1, closed: true } };
export const FreeEvent: Story = { args: { taken: 7, min: 4, max: 12, open: 5, mode: 'free' } };
export const NoMinimum: Story = { args: { taken: 3, min: 1, max: 30, open: 27 } };

const dark = { globals: { theme: 'dark' } };
export const DarkEmpty: Story = { ...Empty, ...dark };
export const DarkTwoMoreNeeded: Story = { ...TwoMoreNeeded, ...dark };
export const DarkHappening: Story = { ...Happening, ...dark };
export const DarkFull: Story = { ...Full, ...dark };
export const DarkClosed: Story = { ...Closed, ...dark };
