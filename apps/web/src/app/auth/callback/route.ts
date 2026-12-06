import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { exchangeCode } from '@/lib/cognito';
import { env } from '@/lib/env';
import { idTokenCookie, OAUTH_STATE_COOKIE, refreshTokenCookie } from '@/lib/session';

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function GET(request: NextRequest) {
  const { APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID } = env();
  const failed = NextResponse.redirect(new URL('/?signIn=failed', APP_URL));
  failed.cookies.delete(OAUTH_STATE_COOKIE);

  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const stored = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
  if (!code || !state || !stored) return failed;

  let saved: { state: string; verifier: string };
  try {
    saved = JSON.parse(stored);
  } catch {
    return failed;
  }
  if (!sameString(saved.state, state)) return failed;

  try {
    const tokens = await exchangeCode({
      domain: COGNITO_DOMAIN!,
      clientId: COGNITO_CLIENT_ID!,
      redirectUri: new URL('/auth/callback', APP_URL).toString(),
      code,
      verifier: saved.verifier,
    });
    const response = NextResponse.redirect(new URL('/onboarding', APP_URL));
    response.cookies.delete(OAUTH_STATE_COOKIE);
    response.cookies.set(idTokenCookie(tokens.id_token, APP_URL));
    if (tokens.refresh_token) {
      response.cookies.set(refreshTokenCookie(tokens.refresh_token, APP_URL));
    }
    return response;
  } catch {
    return failed;
  }
}
