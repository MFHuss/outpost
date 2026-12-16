import { NextResponse, type NextRequest } from 'next/server';
import { serverApi } from '@/lib/api';

// Your photos for the browser (ADR 0050): the next page, and new links when one
// expired. The answers carry signed photo links, so nothing here is cached.
const NO_STORE = { 'cache-control': 'private, no-store' };

export async function GET(request: NextRequest) {
  const cursor = request.nextUrl.searchParams.get('cursor')?.slice(0, 200) || undefined;
  const api = await serverApi();
  const { data, error, response } = await api.GET('/v1/me/recaps', {
    params: { query: cursor ? { cursor } : {} },
  });
  return NextResponse.json(data ?? error ?? null, {
    status: data ? 200 : response.status,
    headers: NO_STORE,
  });
}
