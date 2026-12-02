import { NextResponse, type NextRequest } from 'next/server';
import { config } from '@/lib/config';
import { completeLogin } from '@/lib/oidc';
import { createSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const base = config().appUrl;
  const params = request.nextUrl.searchParams;
  const code = params.get('code');
  const state = params.get('state');
  const fail = (reason: string) => {
    const res = NextResponse.redirect(`${base}/entrar?erro=${reason}`);
    res.cookies.delete('nx_state');
    return res;
  };

  if (params.get('error')) return fail('acesso');
  if (!code || !state || request.cookies.get('nx_state')?.value !== state) return fail('estado');

  try {
    const { session, returnTo } = await completeLogin(code, state);
    await createSession(session);
    const res = NextResponse.redirect(`${base}${returnTo}`);
    res.cookies.delete('nx_state');
    return res;
  } catch {
    return fail('login');
  }
}
