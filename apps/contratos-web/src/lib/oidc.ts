import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { config } from './config';
import { redis } from './redis';
import type { Session } from './session';

const authUrl = () => `${config().issuer}/protocol/openid-connect/auth`;
const tokenUrl = () => `${config().internalIssuer}/protocol/openid-connect/token`;
const logoutUrl = () => `${config().issuer}/protocol/openid-connect/logout`;

const b64url = (buf: Buffer) => buf.toString('base64url');

interface PendingLogin {
  verifier: string;
  nonce: string;
  returnTo: string;
}

/** Início do fluxo Authorization Code + PKCE (S256). Devolve a URL do Keycloak e o `state`. */
export async function beginLogin(returnTo: string): Promise<{ url: string; state: string }> {
  const state = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const nonce = b64url(randomBytes(16));
  const pending: PendingLogin = { verifier, nonce, returnTo };
  await redis().set(`web:oidc:${state}`, JSON.stringify(pending), 'EX', 600);

  const url = new URL(authUrl());
  url.search = new URLSearchParams({
    client_id: config().clientId,
    response_type: 'code',
    scope: 'openid profile email',
    redirect_uri: `${config().appUrl}/callback`,
    state,
    nonce,
    code_challenge: b64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  }).toString();
  return { url: url.toString(), state };
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  id_token: string;
  expires_in: number;
  refresh_expires_in: number;
}

function toSession(t: TokenResponse): Session {
  const now = Math.floor(Date.now() / 1000);
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    idToken: t.id_token,
    accessExpiresAt: now + t.expires_in,
    refreshExpiresAt: now + (t.refresh_expires_in || 8 * 3600),
  };
}

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(tokenUrl(), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config().clientId, ...params }),
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Keycloak recusou a troca de tokens (${res.status})`);
  return (await res.json()) as TokenResponse;
}

/** Conclui o login: confere o `state` (uso único) e o `nonce` do id_token. */
export async function completeLogin(
  code: string,
  state: string,
): Promise<{ session: Session; returnTo: string }> {
  const raw = await redis().getdel(`web:oidc:${state}`);
  if (!raw) throw new Error('Fluxo de login expirado ou inválido');
  const pending = JSON.parse(raw) as PendingLogin;

  const tokens = await tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: `${config().appUrl}/callback`,
    code_verifier: pending.verifier,
  });
  // O id_token veio direto do Keycloak pelo canal servidor-a-servidor; conferimos o nonce.
  const claims = JSON.parse(
    Buffer.from(tokens.id_token.split('.')[1] ?? '', 'base64url').toString(),
  ) as {
    nonce?: string;
  };
  if (claims.nonce !== pending.nonce) throw new Error('nonce divergente');
  return { session: toSession(tokens), returnTo: pending.returnTo };
}

export async function refreshTokens(refreshToken: string): Promise<Session> {
  return toSession(
    await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  );
}

/** URL de logout no Keycloak (encerra a sessão única do realm e volta ao app). */
export function endSessionUrl(idToken: string | undefined): string {
  const url = new URL(logoutUrl());
  url.searchParams.set('client_id', config().clientId);
  url.searchParams.set('post_logout_redirect_uri', `${config().appUrl}/entrar`);
  if (idToken) url.searchParams.set('id_token_hint', idToken);
  return url.toString();
}

/** Só caminhos internos: evita redirecionamento aberto depois do login. */
export function safeReturnTo(value: string | null | undefined): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
    ? value
    : '/';
}
