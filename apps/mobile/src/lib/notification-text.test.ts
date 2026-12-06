import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { notificationText, pathFromPushData } from './notification-text';

const n = (
  kind: Schemas['NotificationDto']['kind'],
  payload: Partial<Schemas['NotificationPayloadDto']> = {},
) =>
  ({
    id: '1',
    kind,
    read: false,
    createdAt: '2026-10-01T16:00:00Z',
    payload: { eventSlug: 'pottery-night', eventTitle: 'Pottery night', ...payload },
  }) as Schemas['NotificationDto'];

describe('notificationText', () => {
  it('words each kind', () => {
    expect(notificationText(n('join_request', { personName: 'Amrit' }))).toBe(
      'Amrit asked to join Pottery night',
    );
    expect(notificationText(n('reminder', { when: '2h' }))).toBe(
      'Pottery night starts in about 2 hours',
    );
    expect(notificationText(n('reminder', { when: '24h' }))).toBe('Pottery night is tomorrow');
  });
});

describe('pathFromPushData', () => {
  it('accepts an in-app path or an event slug', () => {
    expect(pathFromPushData({ path: '/e/pottery-night' })).toBe('/e/pottery-night');
    expect(pathFromPushData({ eventSlug: 'pottery-night' })).toBe('/e/pottery-night');
  });

  it('refuses anything that could leave the app', () => {
    expect(pathFromPushData({ path: 'https://evil.example' })).toBeNull();
    expect(pathFromPushData({ path: '//evil.example/x' })).toBeNull();
    expect(pathFromPushData({ eventSlug: '../x' })).toBeNull();
    expect(pathFromPushData(null)).toBeNull();
  });
});
