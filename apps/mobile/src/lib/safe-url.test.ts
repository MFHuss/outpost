import { describe, expect, it } from 'vitest';
import { safeExternalUrl } from './safe-url';

// Mobile review MOB-4: links that come from other people open only if they are https.
describe('safeExternalUrl', () => {
  it('keeps https links', () => {
    expect(safeExternalUrl('https://chat.whatsapp.com/AbC123')).toBe(
      'https://chat.whatsapp.com/AbC123',
    );
    expect(safeExternalUrl('https://discord.gg/abc?x=1#y')).toBe('https://discord.gg/abc?x=1#y');
    expect(safeExternalUrl('  https://t.me/yyc_runners  ')).toBe('https://t.me/yyc_runners');
  });

  it('refuses other schemes, including ones that open other apps', () => {
    for (const bad of [
      'http://chat.example',
      'javascript:alert(1)',
      'outpost://settings',
      'intent://scan/#Intent;scheme=zxing;end',
      'tel:+14035550100',
      'sms:+14035550100',
      'mailto:a@b.example',
      'file:///etc/hosts',
      'data:text/html,hi',
    ]) {
      expect(safeExternalUrl(bad), bad).toBeNull();
    }
  });

  it('refuses credentials in the host, whitespace inside, and empty values', () => {
    expect(safeExternalUrl('https://chat.whatsapp.com@evil.example/x')).toBeNull();
    expect(safeExternalUrl('https://chat.example/a b')).toBeNull();
    expect(safeExternalUrl('https://')).toBeNull();
    expect(safeExternalUrl('')).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
    expect(safeExternalUrl(undefined)).toBeNull();
  });
});
