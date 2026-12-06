import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { env } from '@/lib/env';
import { ID_TOKEN_COOKIE } from '@/lib/session';

/** "Add to calendar": forwards to the API with the session, so a hidden place is included for people who are in. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const token = (await cookies()).get(ID_TOKEN_COOKIE)?.value;
  const url = new URL(`/v1/events/by-slug/${encodeURIComponent(slug)}/calendar.ics`, env().API_URL);
  const invite = request.nextUrl.searchParams.get('invite');
  if (invite) url.searchParams.set('invite', invite);
  const res = await fetch(url, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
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
