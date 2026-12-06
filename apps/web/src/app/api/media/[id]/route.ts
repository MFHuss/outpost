import { NextResponse } from 'next/server';
import { serverApi } from '@/lib/api';

/** Moderation status of one of your uploads. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const api = await serverApi();
  const { data, response } = await api.GET('/v1/media/{id}', { params: { path: { id } } });
  return NextResponse.json(data ?? null, { status: data ? 200 : response.status });
}
