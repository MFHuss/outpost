import { NextResponse, type NextRequest } from 'next/server';
import { serverApi } from '@/lib/api';
import { jsonBody, rejectCrossOrigin } from '@/lib/route-guard';

// Event recap photos for the browser (ADR 0050). The answers carry signed photo
// links that last 15 minutes, so nothing here is cached or logged.
const NO_STORE = { 'cache-control': 'private, no-store' };

/** A page of the gallery: polling while a photo is checked, and new links when one expired. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cursor = request.nextUrl.searchParams.get('cursor')?.slice(0, 200) || undefined;
  const api = await serverApi();
  const { data, error, response } = await api.GET('/v1/events/{id}/recaps', {
    params: { path: { id }, query: cursor ? { cursor } : {} },
  });
  return NextResponse.json(data ?? error ?? null, {
    status: data ? 200 : response.status,
    headers: NO_STORE,
  });
}

/** Adds an uploaded photo to the event. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const refused = rejectCrossOrigin(request);
  if (refused) return refused;
  const body = await jsonBody(request);
  if (!body) return NextResponse.json(null, { status: 400 });
  const { id } = await params;
  const api = await serverApi();
  // The API validates the fields.
  const { data, error, response } = await api.POST('/v1/events/{id}/recaps', {
    params: { path: { id } },
    body: body as never,
  });
  return NextResponse.json(data ?? error ?? null, {
    status: data ? 201 : response.status,
    headers: NO_STORE,
  });
}
