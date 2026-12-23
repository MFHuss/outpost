import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Button } from './button';
import { SignedInHeader, SignedOutHeader } from './nav';

/** The header on every page (ADR 0062). Two rows on a phone, one from 768 px. */
const meta = {
  title: 'Shell/Header',
  component: SignedInHeader,
  parameters: {
    layout: 'fullscreen',
    nextjs: { appDirectory: true, navigation: { pathname: '/home' } },
  },
  args: { unread: 0, person: { name: 'Jasmeet Mann' } },
} satisfies Meta<typeof SignedInHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

const on = (pathname: string) => ({
  nextjs: { appDirectory: true, navigation: { pathname } },
});

export const Home: Story = {};
export const Unread: Story = { args: { unread: 3 }, parameters: on('/you/crews') };
export const ManyUnread: Story = { args: { unread: 120 }, parameters: on('/notifications') };
export const OnYourProfile: Story = { parameters: on('/you/settings') };
export const StillSettingUp: Story = { args: { person: null } };
export const Dark: Story = { args: { unread: 3 }, globals: { theme: 'dark' } };
export const Phone: Story = {
  args: { unread: 120 },
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
};
export const SignedOut: Story = {
  render: () => (
    <SignedOutHeader>
      <Button tone="secondary">Sign in</Button>
    </SignedOutHeader>
  ),
};
