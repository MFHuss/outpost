// Content-Security-Policy and HSTS (ADR 0027). Built per request in proxy.ts,
// because the script nonce changes every time.

export interface CspSettings {
  nonce: string;
  /** `next dev` needs eval for React's error overlay. */
  dev?: boolean;
  appUrl?: string;
  cognitoDomain?: string;
  /** Where approved photos are served from. Space or comma separated. */
  mediaOrigins?: string;
  /** Where the browser PUTs uploads (the presigned S3 URL). Space or comma separated. */
  uploadOrigins?: string;
  /** NEXT_PUBLIC_MAP_STYLE_URL. Tiles, fonts and sprites share its origin (ADR 0024). */
  mapStyleUrl?: string;
  /** Card forms load Stripe.js (set when NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is). */
  stripe?: boolean;
  /**
   * Where signed links to private recap photos point (ADR 0050): the media
   * bucket's own S3 host, the same host uploads go to. Space or comma separated.
   * Defaults to the upload origins.
   */
  privateMediaOrigins?: string;
  /** This page can show private recap photos (see `showsPrivatePhotos`). */
  privatePhotos?: boolean;
}

/**
 * Pages that show recap photos, which load from signed private links. Only these
 * get the bucket's host in img-src; every other page keeps the narrower policy.
 */
export function showsPrivatePhotos(path: string): boolean {
  return (
    /^\/e\/[^/]+(\/photos)?\/?$/.test(path) ||
    /^\/c\/[^/]+\/?$/.test(path) ||
    /^\/you\/photos\/?$/.test(path) ||
    /^\/admin\/?$/.test(path)
  );
}

// Stripe.js loads from js.stripe.com, draws its card field and 3-D Secure in
// frames from js.stripe.com and hooks.stripe.com, and calls api.stripe.com.
// From Stripe's CSP guidance as we understand it: UNVERIFIED until the first
// test-mode run in a browser.
const STRIPE = {
  script: 'https://js.stripe.com',
  frame: ['https://js.stripe.com', 'https://hooks.stripe.com'],
  connect: 'https://api.stripe.com',
};

/** SeaweedFS from docker-compose. */
const LOCAL_STORAGE = 'http://localhost:9000';
// Used when the settings above are empty. The media CDN has no custom domain
// yet, and presigned uploads go to the bucket's regional S3 host (UNVERIFIED
// until the AWS account exists).
const DEPLOYED_MEDIA = 'https://*.cloudfront.net';
const DEPLOYED_UPLOADS = 'https://*.s3.ca-west-1.amazonaws.com';

function origin(value: string | undefined): string | undefined {
  const url = value?.trim();
  if (!url) return undefined;
  // A wildcard host isn't a valid URL; pass it through if it looks like one.
  if (/^https:\/\/\*(\.[a-z0-9-]+){2,}$/i.test(url)) return url;
  if (!URL.canParse(url)) return undefined;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
  // URL parsing allows ";" in a host name, which would start a new directive.
  return /^[a-z]+:\/\/[a-z0-9.\-[\]:]+$/i.test(parsed.origin) ? parsed.origin : undefined;
}

function origins(value: string | undefined, fallback: string): string[] {
  const list = (value ?? '')
    .split(/[\s,]+/)
    .map(origin)
    .filter((o): o is string => !!o);
  return list.length ? list : [fallback];
}

export function contentSecurityPolicy(settings: CspSettings): string {
  const secure = settings.appUrl?.startsWith('https://') ?? false;
  const media = origins(settings.mediaOrigins, secure ? DEPLOYED_MEDIA : LOCAL_STORAGE);
  const uploads = origins(settings.uploadOrigins, secure ? DEPLOYED_UPLOADS : LOCAL_STORAGE);
  const privateMedia = settings.privatePhotos
    ? settings.privateMediaOrigins?.trim()
      ? origins(settings.privateMediaOrigins, uploads[0]!)
      : uploads
    : [];
  const map = origin(settings.mapStyleUrl);
  // Sign-out is a form POST that redirects to Cognito, and browsers apply
  // form-action to the redirect as well.
  const cognito = origin(settings.cognitoDomain);

  const directives: Record<string, (string | undefined | false)[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      `'nonce-${settings.nonce}'`,
      "'strict-dynamic'",
      settings.dev && "'unsafe-eval'",
      // Ignored by browsers that honour 'strict-dynamic'; kept for older ones.
      settings.stripe && STRIPE.script,
    ],
    // Inline style attributes come from React Aria, MapLibre and the spots bar.
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', ...media, ...privateMedia, map],
    'font-src': ["'self'"],
    'connect-src': ["'self'", ...uploads, map, settings.stripe && STRIPE.connect],
    'frame-src': ["'self'", ...(settings.stripe ? STRIPE.frame : [])],
    // MapLibre runs its worker from our own files or from a blob.
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'", cognito],
    'frame-ancestors': ["'none'"],
  };

  const policy = Object.entries(directives).map(
    ([name, values]) => `${name} ${[...new Set(values.filter(Boolean))].join(' ')}`,
  );
  if (secure) policy.push('upgrade-insecure-requests');
  return policy.join('; ');
}

/** Two years. No `preload`: that is hard to undo and is the domain owner's call. */
export const HSTS = 'max-age=63072000; includeSubDomains';
