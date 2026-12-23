import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const settings: { SUPPORT_EMAIL?: string } = {};
let signedIn = false;
vi.mock('@/lib/env', () => ({ env: () => settings }));
vi.mock('@/lib/api', () => ({ hasSession: async () => signedIn }));

const { default: Page } = await import('./page');
const html = async () => renderToStaticMarkup(await Page());

beforeEach(() => {
  signedIn = false;
  delete settings.SUPPORT_EMAIL;
});

describe('public page about deleting an account', () => {
  it('starts the deletion for someone signed out, and leads there once signed in', async () => {
    expect(await html()).toContain('href="/auth/sign-in?next=%2Fyou%2Fsettings%23delete-account"');
    signedIn = true;
    expect(await html()).toContain('href="/you/settings#delete-account"');
  });

  it('offers email only when there is an address', async () => {
    expect(await html()).not.toContain('mailto:');
    settings.SUPPORT_EMAIL = 'help@outpost.example';
    expect(await html()).toContain('href="mailto:help@outpost.example"');
  });
});
