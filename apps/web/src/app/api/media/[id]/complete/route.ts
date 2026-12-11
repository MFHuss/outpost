import { NextResponse } from 'next/server';
import { serverApi } from '@/lib/api';
import { rejectCrossOrigin } from '@/lib/route-guard';

/** Step 2: the PUT finished; the API checks it and queues moderation. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = rejectCrossOrigin(request);
  if (refused) return refused;

  const { id } = await params;
  const api = await serverApi();
  const { data, response } = await api.POST('/v1/media/{id}/complete', {
    params: { path: { id } },
  });
  return NextResponse.json(data ?? null, { status: data ? 200 : response.status });
}
