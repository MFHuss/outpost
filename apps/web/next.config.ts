import type { NextConfig } from 'next';

export const VENUE_ANSWER_SOURCE = '/venue/answer/:path*';
export const VENUE_ANSWER_HEADERS = [
  { key: 'Referrer-Policy', value: 'strict-origin' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  { key: 'Cache-Control', value: 'private, no-store' },
];

// Source maps are made only to be uploaded to Sentry (ADR 0064). scripts/source-maps.mjs uploads
// them right after the build and always deletes them, so they are never served.
const uploadsSourceMaps = !!process.env.SENTRY_AUTH_TOKEN?.trim();

const nextConfig: NextConfig = {
  productionBrowserSourceMaps: uploadsSourceMaps,
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
        ],
      },
      {
        // The venue's answer page (ADR 0049): the path holds a secret link. Later rules
        // win, so this replaces the general Referrer-Policy. Not `no-referrer`: then
        // the form post's Origin is "null" and the same-origin check refuses it.
        source: VENUE_ANSWER_SOURCE,
        headers: VENUE_ANSWER_HEADERS,
      },
    ];
  },
};

export default nextConfig;
