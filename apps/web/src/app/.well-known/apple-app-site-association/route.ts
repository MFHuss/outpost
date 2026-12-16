import { NextResponse } from 'next/server';
import { appleAppSiteAssociation } from '@/lib/app-links';

// Read at request time: the IDs are runtime settings, not build-time values.
export const dynamic = 'force-dynamic';

/** iOS fetches this to decide which links open the app (`/e/*` only). 404 until configured. */
export function GET() {
  const file = appleAppSiteAssociation({
    APPLE_TEAM_ID: process.env.APPLE_TEAM_ID,
    IOS_BUNDLE_ID: process.env.IOS_BUNDLE_ID,
  });
  if (!file) return new NextResponse(null, { status: 404 });
  return NextResponse.json(file, {
    headers: { 'cache-control': 'public, max-age=3600' },
  });
}
