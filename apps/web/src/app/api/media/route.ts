import { NextResponse, type NextRequest } from 'next/server';
import { serverApi } from '@/lib/api';
import { jsonBody, rejectCrossOrigin } from '@/lib/route-guard';

/** Step 1 of a photo upload: the API returns a short-lived URL to PUT the file to. */
export async function POST(request: NextRequest) {
  const refused = rejectCrossOrigin(request);
  if (refused) return refused;
  const body = await jsonBody(request);
  if (!body) return NextResponse.json(null, { status: 400 });

  const api = await serverApi();
  // The API validates the fields.
  const { data, error, response } = await api.POST('/v1/media', { body: body as never });
  if (!data) return NextResponse.json(error ?? null, { status: response.status });
  return NextResponse.json(data);
}
