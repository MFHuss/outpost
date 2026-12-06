import { NextResponse, type NextRequest } from 'next/server';
import { serverApi } from '@/lib/api';

/** Step 1 of a photo upload: the API returns a short-lived URL to PUT the file to. */
export async function POST(request: NextRequest) {
  const body = await request.json();
  const api = await serverApi();
  const { data, error, response } = await api.POST('/v1/media', { body });
  if (!data) return NextResponse.json(error ?? null, { status: response.status });
  return NextResponse.json(data);
}
