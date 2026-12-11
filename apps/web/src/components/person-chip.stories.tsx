import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { AvatarStack, PersonChip } from './person-chip';

const meta = {
  title: 'People/PersonChip',
  component: PersonChip,
} satisfies Meta<typeof PersonChip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const MetAtEvent: Story = {
  args: { person: { name: 'Sam Okonkwo' }, detail: 'Met at Thursday skate, Max Bell' },
};

export const NameOnly: Story = { args: { person: { name: 'Jo' } } };

export const LongName: Story = {
  args: {
    person: { name: 'Gurpreet Kaur Sandhu-Wallace' },
    detail: 'Regular at Bridgeland Board Game Night',
  },
};

export const Stack: StoryObj<typeof AvatarStack> = {
  render: () => (
    <AvatarStack
      people={[
        { name: 'Maya Chen' },
        { name: 'Tomás Reyes' },
        { name: 'Adaeze Okafor' },
        { name: 'Li Wei' },
      ]}
    />
  ),
};

export const Dark: Story = {
  globals: { theme: 'dark' },
  args: { person: { name: 'Sam Okonkwo' }, detail: 'Met at Thursday skate, Max Bell' },
};
