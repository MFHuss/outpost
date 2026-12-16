import { NextResponse, type NextRequest } from 'next/server';
import { serverApi } from '@/lib/api';
import { rejectCrossOrigin } from '@/lib/route-guard';

/** The uploader deletes their photo, or a host removes one (ADR 0050). */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const refused = rejectCrossOrigin(request);
  if (refused) return refused;
  const { id } = await params;
  const api = await serverApi();
  const { error, response } = await api.DELETE('/v1/recaps/{id}', { params: { path: { id } } });
  if (response.ok) return new NextResponse(null, { status: 204 });
  return NextResponse.json(error ?? null, { status: response.status });
}
