import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Button } from './button';

const meta = {
  title: 'Controls/Button',
  component: Button,
  args: { children: 'Count me in' },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {};
export const Large: Story = { args: { size: 'lg' } };
export const Secondary: Story = { args: { tone: 'secondary', children: 'Maybe later' } };
export const Quiet: Story = { args: { tone: 'quiet', children: 'See who else is going' } };
export const Disabled: Story = { args: { isDisabled: true } };
export const Dark: Story = { globals: { theme: 'dark' } };
export const DarkSecondary: Story = {
  globals: { theme: 'dark' },
  args: { tone: 'secondary', children: 'Maybe later' },
};
