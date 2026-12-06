import { NextResponse, type NextRequest } from 'next/server';
import { serverApi } from '@/lib/api';

/**
 * Same-origin route for the venue picker, which searches as you type in the
 * browser. It forwards the session cookie's token to the API (ADR 0016).
 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get('q') ?? '';
  const api = await serverApi();
  const { data, response } = await api.GET('/v1/venues/search', { params: { query: { q } } });
  if (!data) return NextResponse.json([], { status: response.status });
  return NextResponse.json(data);
}

/** Picking a result stores it as a venue and returns its id. */
export async function POST(request: NextRequest) {
  const { placeId } = (await request.json()) as { placeId?: string };
  const api = await serverApi();
  const { data, response } = await api.POST('/v1/venues', { body: { placeId: placeId ?? '' } });
  if (!data) return NextResponse.json(null, { status: response.status });
  return NextResponse.json(data);
}
