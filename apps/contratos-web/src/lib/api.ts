import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { config } from './config';
import { refreshTokens } from './oidc';
import { destroySession, readSession, saveSession, TENANT_COOKIE } from './session';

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

/** Access token válido (renova com o refresh token faltando menos de 30 s para vencer). */
async function accessToken(): Promise<string> {
  const current = await readSession();
  if (!current) redirect('/entrar');
  const now = Math.floor(Date.now() / 1000);
  if (current.session.accessExpiresAt - now > 30) return current.session.accessToken;
  try {
    const renewed = await refreshTokens(current.session.refreshToken);
    await saveSession(current.id, renewed);
    return renewed.accessToken;
  } catch {
    await destroySession().catch(() => undefined);
    redirect('/entrar');
  }
}

/**
 * Chamada à API pelo servidor do Next, com o token da sessão e o órgão escolhido.
 * 401 volta ao login; 409 (órgão obrigatório) leva à tela de escolha do órgão.
 */
export async function api<T>(
  path: string,
  init: RequestInit = {},
  options: { noTenant?: boolean } = {},
): Promise<T> {
  const token = await accessToken();
  const tenant = (await cookies()).get(TENANT_COOKIE)?.value;
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${token}`);
  if (init.body) headers.set('content-type', 'application/json');
  if (tenant && !options.noTenant) headers.set('x-tenant', tenant);

  const res = await fetch(`${config().apiUrl}${path}`, { ...init, headers, cache: 'no-store' });
  if (res.ok) return (await res.json()) as T;

  const problem = (await res.json().catch(() => null)) as ProblemDetails | null;
  if (res.status === 401) redirect('/entrar?erro=sessao');
  if (problem?.type === 'urn:nexmind:problem:tenant-required') redirect('/orgao');
  if (problem?.type === 'urn:nexmind:problem:tenant-forbidden') redirect('/orgao');
  throw new ApiError(
    problem ?? {
      type: 'urn:nexmind:problem:internal',
      title: 'Erro inesperado',
      status: res.status,
    },
  );
}
