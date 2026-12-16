import { describe, expect, it } from 'vitest';
import { tDynamic } from '@outpost/i18n';
import {
  STAFF_SESSION_MAX_SECONDS,
  freshSignInHref,
  isPrefetchRequest,
  isStaff,
  signInAgainPath,
  staffReturnPath,
} from './staff-session';
import { safeNextPath } from './session';

describe('where a fresh sign-in returns to', () => {
  it('allows /admin and its tabs only', () => {
    expect(staffReturnPath('people')).toBe('/admin?tab=people');
    expect(staffReturnPath('tags')).toBe('/admin?tab=tags');
    expect(staffReturnPath('actioned')).toBe('/admin?tab=actioned');
    for (const tab of [undefined, null, '', 'reports', 'https://evil.example', '//evil', '/x']) {
      expect(staffReturnPath(tab)).toBe('/admin');
    }
  });

  it('builds a link whose target survives the sign-in route', () => {
    const href = freshSignInHref('people');
    const next = new URL(href, 'https://outpost.example').searchParams.get('next');
    expect(safeNextPath(next)).toBe('/admin?tab=people');
    expect(freshSignInHref('nope')).toBe('/auth/sign-in?fresh=1&next=%2Fadmin');
  });

  it('keeps only an allowed tab on the sign-in-again path', () => {
    expect(signInAgainPath('tags')).toBe('/admin/sign-in-again?tab=tags');
    expect(signInAgainPath('other')).toBe('/admin/sign-in-again');
    expect(signInAgainPath(null)).toBe('/admin/sign-in-again');
  });
});

describe('prefetch detection', () => {
  it('spots the headers Next.js and browsers send', () => {
    expect(isPrefetchRequest(new Headers({ 'next-router-prefetch': '1' }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ 'next-router-segment-prefetch': '/_tree' }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ 'sec-purpose': 'prefetch;prerender' }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ rsc: '1', accept: 'text/html' }))).toBe(false);
  });
});

// The API answers recent_sign_in_required at both limits (RECENT_SIGN_IN_SECONDS, STAFF_SESSION_MAX_SECONDS).
describe('the sign-in-again message', () => {
  it('names both limits, so it is true whichever one was passed', () => {
    const text = tDynamic('errors.api.recent_sign_in_required');
    expect(text).toContain(`${STAFF_SESSION_MAX_SECONDS / 3600} hours`);
    expect(text).toContain('10 minutes');
  });
});

describe('who is staff', () => {
  it('is moderators and admins', () => {
    expect(isStaff(['moderator'])).toBe(true);
    expect(isStaff(['admin'])).toBe(true);
    expect(isStaff([])).toBe(false);
    expect(isStaff(['host'])).toBe(false);
  });
});
