import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { SpotsBar } from './spots-bar';

const meta = {
  title: 'Events/SpotsBar',
  component: SpotsBar,
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SpotsBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = { args: { taken: 0, min: 6, max: 8 } };
export const TwoMoreNeeded: Story = { args: { taken: 4, min: 6, max: 8 } };
export const Happening: Story = { args: { taken: 6, min: 6, max: 8 } };
export const Full: Story = { args: { taken: 8, min: 6, max: 8 } };
export const NoMinimum: Story = { args: { taken: 3, min: 1, max: 30 } };
export const FreeEvent: Story = { args: { taken: 11, min: 4, max: 16, mode: 'free' } };
