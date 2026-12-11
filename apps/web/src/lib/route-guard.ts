import 'server-only';
import { NextResponse } from 'next/server';
import { env } from './env';
import { isSameOrigin } from './same-origin';

/** A 403 for requests from other sites, or null to carry on. */
export function rejectCrossOrigin(request: Request): NextResponse | null {
  return isSameOrigin(request.headers, env().APP_URL)
    ? null
    : NextResponse.json({ code: 'forbidden' }, { status: 403 });
}

/** The JSON object in a request body, or null when it isn't one (form posts included). */
export async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') return null;
  try {
    const body: unknown = await request.json();
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
