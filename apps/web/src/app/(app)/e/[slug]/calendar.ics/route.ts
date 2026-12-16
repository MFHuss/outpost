import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { visitorHeaders } from '@/lib/api';
import { env } from '@/lib/env';
import { isEventSlug } from '@/lib/filename';
import { bearerToken } from '@/lib/session';

/** "Add to calendar": forwards to the API with the session, so a hidden place is included for people who are in. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // The slug goes into the download's file name, so only a real one gets through.
  if (!isEventSlug(slug)) return new NextResponse(null, { status: 404 });
  const { API_URL, APP_URL, API_TOKEN_USE } = env();
  const token = bearerToken(await cookies(), APP_URL, API_TOKEN_USE);
  const url = new URL(`/v1/events/by-slug/${slug}/calendar.ics`, API_URL);
  const invite = request.nextUrl.searchParams.get('invite');
  if (invite) url.searchParams.set('invite', invite);
  const res = await fetch(url, {
    headers: {
      ...(await visitorHeaders({ method: 'GET', url: url.href })),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    cache: 'no-store',
  });
  if (!res.ok) return new NextResponse(null, { status: res.status });
  return new NextResponse(await res.text(), {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': `attachment; filename="${slug}.ics"`,
    },
  });
}
