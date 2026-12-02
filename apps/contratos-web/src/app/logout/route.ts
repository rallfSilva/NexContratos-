import { NextResponse } from 'next/server';
import { endSessionUrl } from '@/lib/oidc';
import { destroySession } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** POST (formulário) para impedir logout por link externo. */
export async function POST() {
  const session = await destroySession();
  return NextResponse.redirect(endSessionUrl(session?.idToken), { status: 303 });
}
