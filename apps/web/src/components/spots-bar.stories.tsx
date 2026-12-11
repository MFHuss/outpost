import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Button } from './button';
import { SpotsBar, TearOffProvider, useTearOff } from './spots-bar';

const meta = {
  title: 'Events/SpotsBar',
  component: SpotsBar,
  decorators: [
    (Story) => (
      <div className="w-80 rounded-hand bg-surface p-4 shadow-card">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SpotsBar>;

export default meta;
type Story = StoryObj<typeof meta>;

// Up to 12 spots: tear-off tabs. A taken spot leaves a stub.
export const Empty: Story = { args: { taken: 0, min: 6, max: 8 } };
export const TwoMoreNeeded: Story = { args: { taken: 4, min: 6, max: 8 } };
export const Happening: Story = { args: { taken: 6, min: 6, max: 8 } };
export const Full: Story = { args: { taken: 8, min: 6, max: 8 } };
export const FreeEvent: Story = { args: { taken: 7, min: 4, max: 12, mode: 'free' } };
/** The next tab mid-tear. With reduced motion it simply becomes a stub. */
export const Tearing: Story = { args: { taken: 3, min: 6, max: 8, tearing: true } };
export const Dark: Story = { args: { taken: 4, min: 6, max: 8 }, globals: { theme: 'dark' } };

// Bigger events: a bar.
export const NoMinimum: Story = { args: { taken: 3, min: 1, max: 30 } };
export const LargeFreeEvent: Story = { args: { taken: 11, min: 4, max: 40, mode: 'free' } };

function JoinDemo() {
  const { setTearing } = useTearOff();
  const [taken, setTaken] = useState(5);
  const [joined, setJoined] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <SpotsBar taken={taken} min={6} max={8} />
      {joined ? (
        <p className="font-bold text-success">You&apos;re in</p>
      ) : (
        <Button
          size="lg"
          block
          onPress={() => {
            // Stands in for the join request: the tab tears while it is on its way.
            setTearing(true);
            setTimeout(() => {
              setTearing(false);
              setTaken((n) => n + 1);
              setJoined(true);
            }, 600);
          }}
        >
          Count me in
        </Button>
      )}
    </div>
  );
}

/** The commit moment: press Count me in and your tab tears off the flyer. */
export const CountMeIn: Story = {
  args: { taken: 5, min: 6, max: 8 },
  render: () => (
    <TearOffProvider>
      <JoinDemo />
    </TearOffProvider>
  ),
};
