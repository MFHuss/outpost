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
export const Secondary: Story = { args: { tone: 'secondary', children: 'See the plan' } };
/** Joining from a card. */
export const Line: Story = { args: { tone: 'line', children: "I'm in too" } };
export const Quiet: Story = { args: { tone: 'quiet', children: "I can't make it" } };
export const Disabled: Story = { args: { isDisabled: true } };
export const Focused: Story = { args: { autoFocus: true } };

/** Every tone and size. */
export const All: Story = {
  render: () => (
    <div className="flex flex-col items-start gap-4">
      {(['md', 'lg'] as const).map((size) => (
        <div key={size} className="flex flex-wrap items-center gap-3">
          <Button size={size}>Count me in</Button>
          <Button size={size} tone="line">
            I&apos;m in too
          </Button>
          <Button size={size} tone="secondary">
            See the plan
          </Button>
          <Button size={size} tone="quiet">
            I can&apos;t make it
          </Button>
          <Button size={size} isDisabled>
            Full
          </Button>
        </div>
      ))}
    </div>
  ),
};
export const AllDark: Story = { ...All, globals: { theme: 'dark' } };
