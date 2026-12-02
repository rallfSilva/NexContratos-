import 'server-only';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { config } from './config';
import { redis } from './redis';

export const SESSION_COOKIE = 'nx_session';
export const TENANT_COOKIE = 'nx_tenant';

export interface Session {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  /** epoch em segundos em que o access token expira */
  accessExpiresAt: number;
  /** epoch em segundos em que o refresh token expira (fim da sessão) */
  refreshExpiresAt: number;
}

const key = (id: string) => `web:session:${id}`;

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production' && config().appUrl.startsWith('https://'),
    path: '/',
    maxAge,
  };
}

/**
 * Os tokens ficam no Redis, no servidor; o navegador recebe só um identificador aleatório em
 * cookie httpOnly. Assim os tokens nunca chegam ao JavaScript da página e o logout invalida de verdade.
 */
export async function createSession(session: Session): Promise<void> {
  const id = randomBytes(32).toString('base64url');
  const ttl = Math.max(
    60,
    Math.min(config().sessionTtlSeconds, session.refreshExpiresAt - Math.floor(Date.now() / 1000)),
  );
  await redis().set(key(id), JSON.stringify(session), 'EX', ttl);
  (await cookies()).set(SESSION_COOKIE, id, cookieOptions(ttl));
}

export async function readSession(): Promise<{ id: string; session: Session } | null> {
  const id = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!id) return null;
  const raw = await redis().get(key(id));
  return raw ? { id, session: JSON.parse(raw) as Session } : null;
}

export async function saveSession(id: string, session: Session): Promise<void> {
  const ttl = await redis().ttl(key(id));
  if (ttl > 0) await redis().set(key(id), JSON.stringify(session), 'EX', ttl);
}

export async function destroySession(): Promise<Session | null> {
  const current = await readSession();
  const jar = await cookies();
  if (current) await redis().del(key(current.id));
  jar.delete(SESSION_COOKIE);
  jar.delete(TENANT_COOKIE);
  return current?.session ?? null;
}
