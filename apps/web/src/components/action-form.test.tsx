// @vitest-environment jsdom
import { useActionState, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Button } from './button';
import { TextField } from './fields';
import { ActionForm, ActionFormError, type ActionFormState } from './action-form';

afterEach(cleanup);

type Action = (s: ActionFormState, f: FormData) => Promise<ActionFormState>;

function Probe({ action }: { action: Action }) {
  const [state, submit] = useActionState(action, {});
  const [title, setTitle] = useState('');
  return (
    <ActionForm action={submit} state={state} validationBehavior="aria">
      <TextField
        name="title"
        label="Title"
        value={title}
        onChange={setTitle}
        isInvalid={!!state.fieldErrors?.title}
      />
      <label htmlFor="length">Length</label>
      <select id="length" name="length" defaultValue="120">
        <option value="120">2 hours</option>
        <option value="180">3 hours</option>
      </select>
      <ActionFormError state={state} />
      <Button type="submit">Save</Button>
    </ActionForm>
  );
}

async function submit() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  });
}

describe('ActionForm', () => {
  it('keeps what was typed after an error, announces it and focuses the bad field', async () => {
    const sent: string[] = [];
    render(
      <Probe
        action={async (_s, f) => {
          sent.push(String(f.get('title')));
          return { fieldErrors: { title: 'errors.event.titleRequired' } };
        }}
      />,
    );
    const title = screen.getByRole('textbox', { name: 'Title' });
    fireEvent.change(title, { target: { value: 'Thursday pickleball' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Length' }), {
      target: { value: '180' },
    });
    await submit();

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('Some details need a fix');
    expect((title as HTMLInputElement).value).toBe('Thursday pickleball');
    expect((screen.getByRole('combobox', { name: 'Length' }) as HTMLSelectElement).value).toBe(
      '180',
    );
    expect(document.activeElement).toBe(title);

    // A second submit sends what is on screen, not the mount-time values.
    await submit();
    expect(sent).toEqual(['Thursday pickleball', 'Thursday pickleball']);
  });

  it('keeps the saved values on screen after a successful save', async () => {
    const sent: string[] = [];
    render(
      <Probe
        action={async (_s, f) => {
          sent.push(`${String(f.get('title'))}|${String(f.get('length'))}`);
          return {};
        }}
      />,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Bow River walk' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Length' }), {
      target: { value: '180' },
    });
    await submit();
    await submit();
    expect(sent).toEqual(['Bow River walk|180', 'Bow River walk|180']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the action message beside the button', async () => {
    render(<Probe action={async () => ({ error: 'errors.generic' })} />);
    await submit();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Something went wrong on our side. Try again in a minute.',
      ),
    );
  });
});
