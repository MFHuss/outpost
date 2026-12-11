import { NextResponse, type NextRequest } from 'next/server';
import { serverApi } from '@/lib/api';
import { jsonBody, rejectCrossOrigin } from '@/lib/route-guard';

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
  const refused = rejectCrossOrigin(request);
  if (refused) return refused;
  const placeId = (await jsonBody(request))?.placeId;
  if (typeof placeId !== 'string' || !placeId) return NextResponse.json(null, { status: 400 });

  const api = await serverApi();
  const { data, response } = await api.POST('/v1/venues', { body: { placeId } });
  if (!data) return NextResponse.json(null, { status: response.status });
  return NextResponse.json(data);
}
