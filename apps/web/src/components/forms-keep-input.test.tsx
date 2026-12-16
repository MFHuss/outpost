// @vitest-environment jsdom
// A form whose action fails must not empty what the person typed (React resets a form after every
// action, so each form uses ActionForm, which cancels that).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const postAnnouncement = vi.fn();
const createCrew = vi.fn();
const requestTag = vi.fn();
vi.mock('@/app/(app)/social-actions', () => ({
  postAnnouncement: (...a: unknown[]) => postAnnouncement(...a),
  createCrew: (...a: unknown[]) => createCrew(...a),
  requestTag: (...a: unknown[]) => requestTag(...a),
}));

const { AnnouncementForm } = await import('@/app/(app)/c/[slug]/announcement-form');
const { CreateCrewForm } = await import('@/app/(app)/you/crews/create-crew-form');
const { TagRequestForm } = await import('./tag-request-form');

afterEach(cleanup);

const press = (name: string) =>
  act(async () => fireEvent.click(screen.getByRole('button', { name })));

describe('forms keep what was typed when the action fails', () => {
  it('announcement', async () => {
    postAnnouncement.mockResolvedValue({ error: 'errors.generic' });
    render(<AnnouncementForm slug="calgary-climbers" />);
    const body = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(body, { target: { value: 'Route setting moves to Saturday.' } });
    await press('Post');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(body.value).toBe('Route setting moves to Saturday.');
  });

  it('new crew, and it empties once the crew is made', async () => {
    createCrew.mockResolvedValueOnce({ error: 'errors.generic' });
    render(<CreateCrewForm />);
    const name = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Sunday runners' } });
    await press('Create crew');
    expect(name.value).toBe('Sunday runners');

    createCrew.mockResolvedValueOnce({ done: true });
    await press('Create crew');
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
  });

  it('tag request', async () => {
    requestTag.mockResolvedValue({ error: 'errors.generic' });
    render(<TagRequestForm />);
    const label = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(label, { target: { value: 'Ukrainian folk dance' } });
    await press('Suggest tag');
    expect(label.value).toBe('Ukrainian folk dance');
  });
});
