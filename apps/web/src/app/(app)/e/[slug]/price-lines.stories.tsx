import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { PriceLines } from './price-lines';

// Sample content only. Real screens show what the API returned.
const meta = {
  title: 'Events/PaidPriceLines',
  component: PriceLines,
  decorators: [
    (Story) => (
      <div className="w-96">
        <Story />
      </div>
    ),
  ],
  args: {
    price: {
      priceCents: 1300,
      serviceFeeCents: 200,
      allInCents: 1500,
      refundPolicy: 'half',
      currency: 'CAD',
      goNoGoAt: '2026-10-06T18:00:00-06:00',
    },
    amountCents: 1500,
    feePaid: false,
    chargesNow: false,
    waitlist: false,
    minSpots: 10,
  },
} satisfies Meta<typeof PriceLines>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Before go/no-go: nothing is charged unless the event happens. */
export const BeforeGoNoGo: Story = {};

/** Confirmed: joining charges the card straight away, and the policy is the one from here. */
export const Confirmed: Story = { args: { chargesNow: true } };

/** Confirmed and full: nothing is charged until an offered spot is taken. */
export const ConfirmedFull: Story = { args: { chargesNow: true, waitlist: true } };

/** Rejoining after leaving: the Outpost fee was paid the first time, so only the host's price is charged. */
export const RejoinFeePaid: Story = {
  args: { chargesNow: true, feePaid: true, amountCents: 1300 },
};
