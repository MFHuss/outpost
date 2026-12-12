import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { chatLinkType } from '@outpost/validation';
import { ChatLinkButton, ChatNotice } from './chat-link';

const WHATSAPP = 'https://chat.whatsapp.com/Fk3Lq9ZpX2r8Bq1mN0aBcD';
const TELEGRAM = 'https://t.me/+AbCdEf123_x';

const meta = {
  title: 'Events/Chat link',
  component: ChatLinkButton,
  args: { link: WHATSAPP, host: false },
} satisfies Meta<typeof ChatLinkButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WhatsAppButton: Story = {};
export const TelegramButton: Story = { args: { link: TELEGRAM } };
export const WhatsAppNotice: Story = {
  render: () => <ChatNotice type={chatLinkType(WHATSAPP)!} href={WHATSAPP} />,
};
export const OtherAppNotice: Story = {
  render: () => <ChatNotice type={chatLinkType(TELEGRAM)!} href={TELEGRAM} />,
};
