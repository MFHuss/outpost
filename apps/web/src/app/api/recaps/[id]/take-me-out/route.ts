import { NextResponse, type NextRequest } from 'next/server';
import { serverApi } from '@/lib/api';
import { rejectCrossOrigin } from '@/lib/route-guard';

/** "I'm in this photo". The answer never names anyone (ADR 0050). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const refused = rejectCrossOrigin(request);
  if (refused) return refused;
  const { id } = await params;
  const api = await serverApi();
  const { data, error, response } = await api.POST('/v1/recaps/{id}/take-me-out', {
    params: { path: { id } },
  });
  return NextResponse.json(data ?? error ?? null, { status: data ? 200 : response.status });
}
