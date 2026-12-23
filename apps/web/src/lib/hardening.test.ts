import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, privatePhotoOrigin } from './csp';
import { parseEnv } from './env-schema';
import { isEventSlug } from './filename';
import { safeExternalHref } from './safe-href';
import { isSameOrigin } from './same-origin';
import { needsSession } from './session-routes';

function directives(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split('; ').map((d) => {
      const [name, ...values] = d.split(' ');
      return [name!, values];
    }),
  );
}

describe('Content-Security-Policy', () => {
  const deployed = directives(
    contentSecurityPolicy({
      nonce: 'abc',
      appUrl: 'https://outpost.example',
      cognitoDomain: 'https://auth.outpost.example',
      mapStyleUrl: 'https://tiles.example/style.json',
    }),
  );

  it('lets Stripe.js in only when a publishable key is set', () => {
    expect(deployed['frame-src']).toEqual(["'self'"]);
    expect(deployed['connect-src']).not.toContain('https://api.stripe.com');
    const withStripe = directives(
      contentSecurityPolicy({ nonce: 'abc', appUrl: 'https://outpost.example', stripe: true }),
    );
    expect(withStripe['frame-src']).toContain('https://js.stripe.com');
    expect(withStripe['frame-src']).toContain('https://hooks.stripe.com');
    expect(withStripe['connect-src']).toContain('https://api.stripe.com');
    expect(withStripe['script-src']).toContain("'strict-dynamic'");
  });

  it('lets error reports out to the DSN host only, and only when one is set (ADR 0065)', () => {
    const connect = (errorReportingDsn?: string) =>
      directives(
        contentSecurityPolicy({
          nonce: 'abc',
          appUrl: 'https://outpost.example',
          errorReportingDsn,
        }),
      )['connect-src']!;
    expect(connect().join(' ')).not.toContain('sentry');
    expect(connect('https://key@*.sentry.io/1')).toEqual(connect());
    expect(connect('https://key@o1.ingest.de.sentry.io/42')).toEqual([
      ...connect(),
      'https://o1.ingest.de.sentry.io',
    ]);
  });

  it('only runs scripts that carry the nonce', () => {
    expect(deployed['script-src']).toEqual(["'self'", "'nonce-abc'", "'strict-dynamic'"]);
  });

  it('locks down framing, plugins, base and form targets', () => {
    expect(deployed['default-src']).toEqual(["'self'"]);
    expect(deployed['frame-ancestors']).toEqual(["'none'"]);
    expect(deployed['object-src']).toEqual(["'none'"]);
    expect(deployed['base-uri']).toEqual(["'self'"]);
    // Sign-out is a form that redirects to Cognito.
    expect(deployed['form-action']).toEqual(["'self'", 'https://auth.outpost.example']);
    expect(deployed['upgrade-insecure-requests']).toEqual([]);
  });

  it('allows the map, photos and uploads', () => {
    expect(deployed['img-src']).toContain('https://*.cloudfront.net');
    expect(deployed['img-src']).toContain('https://tiles.example');
    expect(deployed['img-src']).toContain('blob:');
    expect(deployed['connect-src']).toEqual([
      "'self'",
      'https://*.s3.ca-west-1.amazonaws.com',
      'https://tiles.example',
    ]);
    expect(deployed['worker-src']).toEqual(["'self'", 'blob:']);
  });

  it('takes media and upload origins from settings', () => {
    const custom = directives(
      contentSecurityPolicy({
        nonce: 'abc',
        appUrl: 'https://outpost.example',
        mediaOrigins: 'https://media.outpost.example/public',
        uploadOrigins: 'https://bucket.s3.amazonaws.com, not-a-url',
      }),
    );
    expect(custom['img-src']).toContain('https://media.outpost.example');
    expect(custom['img-src']).not.toContain('https://*.cloudfront.net');
    expect(custom['connect-src']).toEqual(["'self'", 'https://bucket.s3.amazonaws.com']);
  });

  it('allows the one private photo host on every page, never a wildcard (ADR 0050)', () => {
    const prod = 'https://outpost-prod-media.s3.ca-west-1.amazonaws.com';
    const staging = 'https://outpost-staging-media.s3.ca-west-1.amazonaws.com';
    const settings = { nonce: 'abc', appUrl: 'https://outpost.example' };
    // The policy has no page in it: what Home gets is what the event page gets.
    const fromUploads = directives(contentSecurityPolicy({ ...settings, uploadOrigins: prod }));
    expect(fromUploads['img-src']).toContain(prod);
    const own = directives(
      contentSecurityPolicy({ ...settings, uploadOrigins: prod, privateMediaOrigins: staging }),
    );
    expect(own['img-src']).toContain(staging);
    expect(own['img-src']).not.toContain(prod);
    // Exactly one host, even when the setting lists more.
    const two = directives(
      contentSecurityPolicy({ ...settings, privateMediaOrigins: `${staging} ${prod}` }),
    );
    expect(two['img-src']).toContain(staging);
    expect(two['img-src']).not.toContain(prod);
    for (const p of [fromUploads, own, two]) {
      // (The public CDN's own default is not this setting's business.)
      expect(p['img-src']!.some((v) => v.includes('*') && v.includes('amazonaws'))).toBe(false);
    }
  });

  it('fails closed without a single bucket host: no private host, no regional wildcard', () => {
    expect(deployed['img-src']!.some((v) => v.includes('amazonaws'))).toBe(false);
    expect(privatePhotoOrigin(undefined, undefined)).toBeUndefined();
    expect(privatePhotoOrigin('', '  ')).toBeUndefined();
    expect(privatePhotoOrigin('https://*.s3.ca-west-1.amazonaws.com', undefined)).toBeUndefined();
    // A bad PRIVATE_MEDIA_ORIGIN is not quietly swapped for another host.
    expect(
      privatePhotoOrigin('https://a.s3.amazonaws.com; script-src *', 'https://b.example'),
    ).toBeUndefined();
    const injected = directives(
      contentSecurityPolicy({
        nonce: 'abc',
        privateMediaOrigins: 'https://a.s3.amazonaws.com; script-src *',
      }),
    );
    expect(injected['script-src']).toEqual(["'self'", "'nonce-abc'", "'strict-dynamic'"]);
  });

  it('cannot be given extra directives through a setting', () => {
    const policy = contentSecurityPolicy({
      nonce: 'abc',
      mediaOrigins: 'https://a.example;script-src',
    });
    expect(policy.match(/script-src/g)).toHaveLength(1);
  });

  it('works on a developer machine: local storage, no https upgrade, eval for next dev only', () => {
    const local = directives(
      contentSecurityPolicy({ nonce: 'abc', appUrl: 'http://localhost:3000', dev: true }),
    );
    expect(local['img-src']).toContain('http://localhost:9000');
    expect(local['connect-src']).toContain('http://localhost:9000');
    expect(local['script-src']).toContain("'unsafe-eval'");
    expect(local['upgrade-insecure-requests']).toBeUndefined();
  });
});

describe('web settings', () => {
  const cognito = {
    API_URL: 'https://api.outpost.example',
    APP_URL: 'https://outpost.example',
    AUTH_MODE: 'cognito',
    COGNITO_DOMAIN: 'https://auth.outpost.example',
    COGNITO_CLIENT_ID: 'c',
    COGNITO_USER_POOL_ID: 'ca-west-1_AbC123',
  };
  const local = {
    API_URL: 'http://localhost:3001',
    APP_URL: 'http://localhost:3000',
    AUTH_MODE: 'local',
  };

  it('accepts a deployed and a local setup', () => {
    expect(parseEnv(cognito).API_TOKEN_USE).toBe('id');
    expect(parseEnv(local).AUTH_MODE).toBe('local');
  });

  it('refuses local sign-in on a public address', () => {
    expect(() => parseEnv({ ...local, APP_URL: 'https://outpost.example' })).toThrow(/localhost/);
  });

  it('refuses made-up policy texts outside local mode', () => {
    const texts = { LOCAL_POLICY_TEXTS: '{}' };
    expect(parseEnv({ ...local, ...texts }).LOCAL_POLICY_TEXTS).toBe('{}');
    expect(() => parseEnv({ ...cognito, ...texts })).toThrow(/LOCAL_POLICY_TEXTS/);
  });

  it('refuses an http app URL outside localhost', () => {
    expect(() => parseEnv({ ...cognito, APP_URL: 'http://outpost.example' })).toThrow(/https/);
  });

  it('refuses a mistyped error reporting DSN instead of leaving reports silently off', () => {
    const dsn = (NEXT_PUBLIC_SENTRY_DSN: string) =>
      parseEnv({ ...cognito, NEXT_PUBLIC_SENTRY_DSN });
    expect(dsn('').NEXT_PUBLIC_SENTRY_DSN).toBeUndefined();
    expect(dsn('https://key@o1.ingest.de.sentry.io/42').NEXT_PUBLIC_SENTRY_DSN).toBeTruthy();
    expect(() => dsn('o1.ingest.de.sentry.io')).toThrow(/NEXT_PUBLIC_SENTRY_DSN/);
  });

  it('needs the user pool id to check tokens', () => {
    expect(() => parseEnv({ ...cognito, COGNITO_USER_POOL_ID: '' })).toThrow(/USER_POOL_ID/);
  });

  it('has no privacy contact until one is set, and only a real address (SOC-APP-19)', () => {
    expect(parseEnv(cognito).PRIVACY_CONTACT_EMAIL).toBeUndefined();
    expect(
      parseEnv({ ...cognito, PRIVACY_CONTACT_EMAIL: ' ' }).PRIVACY_CONTACT_EMAIL,
    ).toBeUndefined();
    expect(
      parseEnv({ ...cognito, PRIVACY_CONTACT_EMAIL: 'privacy@outpost.example' })
        .PRIVACY_CONTACT_EMAIL,
    ).toBe('privacy@outpost.example');
    expect(() => parseEnv({ ...cognito, PRIVACY_CONTACT_EMAIL: 'ask us' })).toThrow();
  });
});

describe('same-origin check', () => {
  const app = 'https://outpost.example';
  const check = (headers: Record<string, string>) => isSameOrigin(new Headers(headers), app);

  it('accepts our own pages', () => {
    expect(check({ origin: app })).toBe(true);
    expect(check({ 'sec-fetch-site': 'same-origin' })).toBe(true);
  });

  it('refuses other sites, sibling subdomains and unlabelled requests', () => {
    expect(check({ origin: 'https://evil.example' })).toBe(false);
    expect(check({ origin: 'https://other.outpost.example' })).toBe(false);
    expect(check({ origin: 'null' })).toBe(false);
    expect(check({ 'sec-fetch-site': 'same-site' })).toBe(false);
    expect(check({})).toBe(false);
  });
});

describe('links and file names from outside', () => {
  it('only links to https addresses', () => {
    expect(safeExternalHref('https://chat.whatsapp.com/abc')).toBe('https://chat.whatsapp.com/abc');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'http://x.example', '/a', '']) {
      expect(safeExternalHref(bad)).toBeUndefined();
    }
  });

  it('only accepts real event slugs for downloads', () => {
    expect(isEventSlug('thursday-pickup-soccer-k3m9qa')).toBe(true);
    for (const bad of ['a"; filename="x.exe', 'a\r\nb', '../etc', 'Café', '', 'a'.repeat(81)]) {
      expect(isEventSlug(bad)).toBe(false);
    }
  });
});

describe('signed-in areas', () => {
  it.each([
    '/onboarding',
    '/onboarding/age',
    '/home',
    '/create',
    '/plans',
    '/notifications',
    '/you/settings',
    '/u/sam',
    '/admin',
    '/e/pancakes-k3m9qa/manage',
    '/e/pancakes-k3m9qa/edit',
    '/c/new',
    '/c/bow-river/edit',
    '/c/bow-river/members',
  ])('%s needs a session', (path) => {
    expect(needsSession(path)).toBe(true);
  });

  it.each([
    '/',
    '/explore',
    '/help',
    '/e/pancakes-k3m9qa',
    '/c',
    '/c/bow-river',
    '/onboarding/not-yet',
    '/auth/callback',
    '/homepage',
  ])('%s is public', (path) => {
    expect(needsSession(path)).toBe(false);
  });

  it("keeps the venue's answer page public: the link is the credential", () => {
    expect(needsSession(`/venue/answer/${'k'.repeat(43)}`)).toBe(false);
  });
});

describe('venue answer page headers (ADR 0049)', () => {
  it('come after the general rule, so they replace its Referrer-Policy', async () => {
    const { default: config } = await import('../../next.config');
    const rules = await config.headers!();
    const last = rules.at(-1)!;
    expect(last.source).toBe('/venue/answer/:path*');
    const value = (key: string) => last.headers.find((h) => h.key === key)?.value;
    // Not no-referrer: the form post would then carry Origin: null and be refused.
    expect(value('Referrer-Policy')).toBe('strict-origin');
    expect(value('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(rules[0]!.headers.find((h) => h.key === 'Referrer-Policy')?.value).toBe(
      'strict-origin-when-cross-origin',
    );
  });
});
