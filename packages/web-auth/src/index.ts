import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { NextResponse, type NextRequest } from 'next/server';
import type { WebAuthOptions } from './options';

export { optionsFromEnv, type WebAuthOptions } from './options';

export interface Session {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  /** epoch (s) em que o access token expira */
  accessExpiresAt: number;
  /** epoch (s) em que o refresh token expira (fim da sessão) */
  refreshExpiresAt: number;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  correlationId?: string;
  [extra: string]: unknown;
}

export class ApiError extends Error {
  constructor(readonly problem: ProblemDetails) {
    super(problem.detail ?? problem.title);
  }
  get slug(): string {
    return this.problem.type.replace('urn:nexmind:problem:', '');
  }
}

interface PendingLogin {
  verifier: string;
  nonce: string;
  returnTo: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  id_token: string;
  expires_in: number;
  refresh_expires_in: number;
}

const b64url = (buf: Buffer) => buf.toString('base64url');

/** Só caminhos internos: evita redirecionamento aberto depois do login. */
export function safeReturnTo(value: string | null | undefined): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
    ? value
    : '/';
}

const globalForRedis = globalThis as unknown as { nexRedis?: Map<string, Redis> };

/**
 * Autenticação de um frontend Next: Authorization Code + PKCE (S256) feito no servidor. Os tokens
 * ficam no Redis; o navegador recebe só um identificador aleatório em cookie httpOnly, então os
 * tokens nunca chegam ao JavaScript da página e o logout invalida de verdade.
 */
export function createWebAuth(getOptions: () => WebAuthOptions) {
  const opts = () => getOptions();
  const names = () => ({
    session: `nx_${opts().app}_session`,
    state: `nx_${opts().app}_state`,
    tenant: `nx_${opts().app}_tenant`,
    keyPrefix: `web:${opts().app}`,
  });

  const redis = (): Redis => {
    const pool = (globalForRedis.nexRedis ??= new Map());
    let client = pool.get(opts().app);
    if (!client) {
      client = new Redis(opts().redisUrl, {
        maxRetriesPerRequest: 2,
        connectionName: `nexmind-web-${opts().app}`,
      });
      pool.set(opts().app, client);
    }
    return client;
  };

  const secure = () => opts().appUrl.startsWith('https://');
  const cookieOptions = (maxAge: number) => ({
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production' && secure(),
    path: '/',
    maxAge,
  });
  const sessionKey = (id: string) => `${names().keyPrefix}:session:${id}`;

  /* ----------------------------------------------------------------- tokens */
  const tokenRequest = async (params: Record<string, string>): Promise<TokenResponse> => {
    const res = await fetch(`${opts().internalIssuer}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: opts().clientId, ...params }),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Keycloak recusou a troca de tokens (${res.status})`);
    return (await res.json()) as TokenResponse;
  };

  const toSession = (t: TokenResponse): Session => {
    const now = Math.floor(Date.now() / 1000);
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      idToken: t.id_token,
      accessExpiresAt: now + t.expires_in,
      refreshExpiresAt: now + (t.refresh_expires_in || 8 * 3600),
    };
  };

  /* ---------------------------------------------------------------- sessão */
  const createSession = async (session: Session): Promise<void> => {
    const id = randomBytes(32).toString('base64url');
    const ttl = Math.max(
      60,
      Math.min(opts().sessionTtlSeconds, session.refreshExpiresAt - Math.floor(Date.now() / 1000)),
    );
    await redis().set(sessionKey(id), JSON.stringify(session), 'EX', ttl);
    (await cookies()).set(names().session, id, cookieOptions(ttl));
  };

  const readSession = async (): Promise<{ id: string; session: Session } | null> => {
    const id = (await cookies()).get(names().session)?.value;
    if (!id) return null;
    const raw = await redis().get(sessionKey(id));
    return raw ? { id, session: JSON.parse(raw) as Session } : null;
  };

  const saveSession = async (id: string, session: Session): Promise<void> => {
    const ttl = await redis().ttl(sessionKey(id));
    if (ttl > 0) await redis().set(sessionKey(id), JSON.stringify(session), 'EX', ttl);
  };

  const destroySession = async (): Promise<Session | null> => {
    const current = await readSession();
    const jar = await cookies();
    if (current) await redis().del(sessionKey(current.id));
    jar.delete(names().session);
    jar.delete(names().tenant);
    return current?.session ?? null;
  };

  const setTenant = async (slug: string): Promise<void> => {
    (await cookies()).set(names().tenant, slug, cookieOptions(8 * 3600));
  };

  /* ------------------------------------------------------------------- API */
  const accessToken = async (): Promise<string> => {
    const current = await readSession();
    if (!current) redirect('/entrar');
    const now = Math.floor(Date.now() / 1000);
    if (current.session.accessExpiresAt - now > 30) return current.session.accessToken;
    try {
      const renewed = toSession(
        await tokenRequest({
          grant_type: 'refresh_token',
          refresh_token: current.session.refreshToken,
        }),
      );
      await saveSession(current.id, renewed);
      return renewed.accessToken;
    } catch {
      await destroySession().catch(() => undefined);
      redirect('/entrar');
    }
  };

  /**
   * Chamada à API pelo servidor do Next, com o token da sessão (e o órgão escolhido nos apps de
   * clientes). 401 volta à entrada; 409 (órgão obrigatório) leva à escolha do órgão.
   */
  const send = async (
    path: string,
    init: RequestInit = {},
    options: { noTenant?: boolean } = {},
  ): Promise<Response> => {
    const token = await accessToken();
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${token}`);
    // multipart (upload de arquivo): o fetch define o content-type com o boundary
    if (init.body && !(init.body instanceof FormData)) {
      headers.set('content-type', 'application/json');
    }
    if (opts().tenantScoped && !options.noTenant) {
      const tenant = (await cookies()).get(names().tenant)?.value;
      if (tenant) headers.set('x-tenant', tenant);
    }
    return fetch(`${opts().apiUrl}${path}`, { ...init, headers, cache: 'no-store' });
  };

  /**
   * Resposta crua da API, para repassar arquivos ao navegador sem carregar tudo na memória.
   * 401 volta à entrada; os demais erros ficam com quem chamou.
   */
  const apiStream = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const res = await send(path, init);
    if (res.status === 401) redirect('/entrar?erro=sessao');
    return res;
  };

  const api = async <T>(
    path: string,
    init: RequestInit = {},
    options: { noTenant?: boolean } = {},
  ): Promise<T> => {
    const res = await send(path, init, options);
    if (res.ok) return (await res.json()) as T;

    const problem = (await res.json().catch(() => null)) as ProblemDetails | null;
    if (res.status === 401) redirect('/entrar?erro=sessao');
    if (opts().tenantScoped && problem) {
      if (problem.type === 'urn:nexmind:problem:tenant-required') redirect('/orgao');
      if (problem.type === 'urn:nexmind:problem:tenant-forbidden') redirect('/orgao');
    }
    throw new ApiError(
      problem ?? {
        type: 'urn:nexmind:problem:internal',
        title: 'Erro inesperado',
        status: res.status,
      },
    );
  };

  /* ------------------------------------------------- rotas /login /callback /logout */
  const handlers = {
    async login(request: NextRequest) {
      const returnTo = safeReturnTo(request.nextUrl.searchParams.get('returnTo'));
      const state = b64url(randomBytes(24));
      const verifier = b64url(randomBytes(48));
      const nonce = b64url(randomBytes(16));
      const pending: PendingLogin = { verifier, nonce, returnTo };
      await redis().set(`${names().keyPrefix}:oidc:${state}`, JSON.stringify(pending), 'EX', 600);

      const url = new URL(`${opts().issuer}/protocol/openid-connect/auth`);
      url.search = new URLSearchParams({
        client_id: opts().clientId,
        response_type: 'code',
        scope: 'openid profile email',
        redirect_uri: `${opts().appUrl}/callback`,
        state,
        nonce,
        code_challenge: b64url(createHash('sha256').update(verifier).digest()),
        code_challenge_method: 'S256',
      }).toString();

      const res = NextResponse.redirect(url.toString());
      // O cookie amarra o `state` a este navegador (proteção contra CSRF no login).
      res.cookies.set(names().state, state, { ...cookieOptions(600), secure: secure() });
      return res;
    },

    async callback(request: NextRequest) {
      const base = opts().appUrl;
      const params = request.nextUrl.searchParams;
      const code = params.get('code');
      const state = params.get('state');
      const fail = (reason: string) => {
        const res = NextResponse.redirect(`${base}/entrar?erro=${reason}`);
        res.cookies.delete(names().state);
        return res;
      };

      if (params.get('error')) return fail('acesso');
      if (!code || !state || request.cookies.get(names().state)?.value !== state)
        return fail('estado');

      try {
        const raw = await redis().getdel(`${names().keyPrefix}:oidc:${state}`);
        if (!raw) return fail('login');
        const pending = JSON.parse(raw) as PendingLogin;
        const tokens = await tokenRequest({
          grant_type: 'authorization_code',
          code,
          redirect_uri: `${base}/callback`,
          code_verifier: pending.verifier,
        });
        // O id_token veio direto do Keycloak pelo canal servidor-a-servidor; conferimos o nonce.
        const claims = JSON.parse(
          Buffer.from(tokens.id_token.split('.')[1] ?? '', 'base64url').toString(),
        ) as { nonce?: string };
        if (claims.nonce !== pending.nonce) return fail('login');

        await createSession(toSession(tokens));
        const res = NextResponse.redirect(`${base}${safeReturnTo(pending.returnTo)}`);
        res.cookies.delete(names().state);
        return res;
      } catch {
        return fail('login');
      }
    },

    /** POST (formulário), para impedir logout por link externo. */
    async logout() {
      const session = await destroySession();
      const url = new URL(`${opts().issuer}/protocol/openid-connect/logout`);
      url.searchParams.set('client_id', opts().clientId);
      url.searchParams.set('post_logout_redirect_uri', `${opts().appUrl}/entrar`);
      if (session?.idToken) url.searchParams.set('id_token_hint', session.idToken);
      return NextResponse.redirect(url.toString(), { status: 303 });
    },
  };

  return { api, apiStream, readSession, destroySession, setTenant, handlers };
}
