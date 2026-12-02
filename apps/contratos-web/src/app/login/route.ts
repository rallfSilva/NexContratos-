import { NextResponse, type NextRequest } from 'next/server';
import { config } from '@/lib/config';
import { beginLogin, safeReturnTo } from '@/lib/oidc';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get('returnTo'));
  const { url, state } = await beginLogin(returnTo);
  const res = NextResponse.redirect(url);
  // O cookie amarra o `state` a este navegador (proteção contra CSRF no login).
  res.cookies.set('nx_state', state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config().appUrl.startsWith('https://'),
    path: '/',
    maxAge: 600,
  });
  return res;
}
