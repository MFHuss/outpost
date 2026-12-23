import { NextResponse } from 'next/server';
import { androidAssetLinks } from '@/lib/app-links';

// Read at request time: the values are runtime settings, not build-time ones.
export const dynamic = 'force-dynamic';

/** Android checks this before event links open the app without asking. 404 until configured. */
export function GET() {
  const file = androidAssetLinks({
    ANDROID_PACKAGE: process.env.ANDROID_PACKAGE,
    ANDROID_CERT_SHA256: process.env.ANDROID_CERT_SHA256,
  });
  if (!file) return new NextResponse(null, { status: 404 });
  return NextResponse.json(file, {
    headers: { 'cache-control': 'public, max-age=3600' },
  });
}
