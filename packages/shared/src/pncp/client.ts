import { type FetchLike, HttpClient, type HttpResponse } from '../integrations/http.js';
import {
  PNCP_ALLOWED_HOSTS,
  PNCP_CONSULTA_API,
  PNCP_ENVIRONMENTS,
  type PncpEnvironment,
} from './environments.js';

/**
 * Cliente do PNCP (Manual de Integração 2.6).
 *
 * A credencial é da plataforma (a NexMind, credenciada no MGI), uma por ambiente, e só existe no
 * worker. O login (`POST /v1/usuarios/login`) devolve o JWT no cabeçalho `Authorization`, válido
 * por cerca de 1 hora; o cliente guarda o token em memória e renova antes de vencer ou depois de
 * um 401. Tabelas de domínio e consultas não exigem autenticação.
 */

export interface PncpCredential {
  login: string;
  password: string;
}

export type PncpCredentialProvider = (env: PncpEnvironment) => PncpCredential | null;

export class PncpCredentialMissing extends Error {
  constructor(readonly environment: PncpEnvironment) {
    super(`credencial do PNCP não configurada para o ambiente ${environment}`);
    this.name = 'PncpCredentialMissing';
  }
}

export class PncpAuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'PncpAuthError';
  }
}

/** Tabelas de domínio consultadas pela API (todas públicas). */
export const PNCP_DOMAIN_ENDPOINTS = {
  modalidade: '/v1/modalidades',
  amparo_legal: '/v1/amparos-legais',
  tipo_contrato: '/v1/tipos-contratos',
  tipo_documento: '/v1/tipos-documentos',
  // Caminho conforme o padrão das demais tabelas; conferir no OpenAPI vivo (seção 7.50 do manual).
  tipo_instrumento_cobranca: '/v1/tipos-instrumentos-cobranca',
} as const;
export type PncpApiDomain = keyof typeof PNCP_DOMAIN_ENDPOINTS;

/**
 * Tabelas do manual sem serviço de consulta (copiadas da versão 2.6). A atualização semanal não
 * mexe nelas; mudam com o manual.
 */
export const PNCP_MANUAL_DOMAINS = {
  categoria_processo: [
    [1, 'Cessão'],
    [2, 'Compras'],
    [3, 'Informática (TIC)'],
    [4, 'Internacional'],
    [5, 'Locação Imóveis'],
    [6, 'Mão de Obra'],
    [7, 'Obras'],
    [8, 'Serviços'],
    [9, 'Serviços de Engenharia'],
    [10, 'Serviços de Saúde'],
    [11, 'Alienação de bens móveis/imóveis'],
  ],
  tipo_termo_contrato: [
    [1, 'Termo de Rescisão'],
    [2, 'Termo Aditivo'],
    [3, 'Termo de Apostilamento'],
  ],
  tipo_parte_ata: [
    [1, 'Gerenciadora'],
    [2, 'Participante'],
    [3, 'Não Participante'],
  ],
} as const satisfies Record<string, readonly (readonly [number, string])[]>;
export type PncpManualDomain = keyof typeof PNCP_MANUAL_DOMAINS;
export type PncpDomain = PncpApiDomain | PncpManualDomain;
export const PNCP_DOMAINS: PncpDomain[] = [
  ...(Object.keys(PNCP_DOMAIN_ENDPOINTS) as PncpApiDomain[]),
  ...(Object.keys(PNCP_MANUAL_DOMAINS) as PncpManualDomain[]),
];

export interface PncpDomainValue {
  code: string;
  name: string;
  active: boolean;
}

export interface PncpUser {
  id: number | null;
  login: string;
  entesAutorizados: { cnpj: string; razaoSocial: string | null }[];
}

export interface PncpClientOptions {
  credentials: PncpCredentialProvider;
  timeoutMs?: number;
  ratePerSecond?: number;
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Margem para renovar o token antes de vencer (o PNCP informa validade de 1 hora). */
const TOKEN_TTL_MS = 50 * 60 * 1000;

export interface PncpCallResult {
  response: HttpResponse;
  method: string;
  path: string;
}

export class PncpClient {
  readonly http: HttpClient;
  private readonly tokens = new Map<PncpEnvironment, { token: string; expiresAt: number }>();
  private readonly now: () => number;

  constructor(private readonly options: PncpClientOptions) {
    this.now = options.now ?? (() => Date.now());
    this.http = new HttpClient({
      allowedHosts: PNCP_ALLOWED_HOSTS,
      timeoutMs: options.timeoutMs ?? 30_000,
      ratePerSecond: options.ratePerSecond ?? 2,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      now: this.now,
      ...(options.sleep ? { sleep: options.sleep } : {}),
    });
  }

  hasCredential(env: PncpEnvironment): boolean {
    return this.options.credentials(env) !== null;
  }

  credentialLogin(env: PncpEnvironment): string | null {
    return this.options.credentials(env)?.login ?? null;
  }

  /** Login no ambiente; o token fica em memória até perto de vencer. */
  async login(env: PncpEnvironment, force = false): Promise<string> {
    const cached = this.tokens.get(env);
    if (!force && cached && cached.expiresAt > this.now()) return cached.token;
    const credential = this.options.credentials(env);
    if (!credential) throw new PncpCredentialMissing(env);
    const res = await this.http.request({
      method: 'POST',
      url: `${PNCP_ENVIRONMENTS[env].api}/v1/usuarios/login`,
      json: { login: credential.login, senha: credential.password },
    });
    const header = res.headers['authorization'] ?? '';
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (res.status >= 400 || !token) {
      this.tokens.delete(env);
      throw new PncpAuthError(
        res.status === 401 || res.status === 403 || (res.status < 400 && !token)
          ? 'login ou senha da plataforma recusados pelo PNCP'
          : `falha no login do PNCP (HTTP ${res.status})`,
        res.status,
      );
    }
    this.tokens.set(env, { token, expiresAt: this.now() + TOKEN_TTL_MS });
    return token;
  }

  forgetToken(env: PncpEnvironment): void {
    this.tokens.delete(env);
  }

  /** Chamada à API de manutenção com o token; um 401 renova o token e tenta uma vez de novo. */
  async call(
    env: PncpEnvironment,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: { json?: unknown; form?: FormData; headers?: Record<string, string> },
  ): Promise<PncpCallResult> {
    const url = `${PNCP_ENVIRONMENTS[env].api}${path}`;
    const send = async (token: string) =>
      this.http.request({
        method,
        url,
        headers: { authorization: `Bearer ${token}`, ...(body?.headers ?? {}) },
        ...(body?.json !== undefined ? { json: body.json } : {}),
        ...(body?.form ? { form: body.form } : {}),
      });
    let res = await send(await this.login(env));
    if (res.status === 401) {
      res = await send(await this.login(env, true));
    }
    return { response: res, method, path };
  }

  /** GET público (domínios e consultas de manutenção abertas). */
  async publicGet(env: PncpEnvironment, path: string): Promise<HttpResponse> {
    return this.http.request({ method: 'GET', url: `${PNCP_ENVIRONMENTS[env].api}${path}` });
  }

  /** GET na API de Consultas (produção, pública). */
  async consulta(
    path: string,
    params: Record<string, string | number | undefined>,
  ): Promise<HttpResponse> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params))
      if (v !== undefined && v !== '') qs.set(k, String(v));
    return this.http.request({
      method: 'GET',
      url: `${PNCP_CONSULTA_API}${path}?${qs.toString()}`,
    });
  }

  /** Usuário da plataforma e seus entes autorizados (`GET /v1/usuarios?login=`). */
  async currentUser(env: PncpEnvironment): Promise<PncpUser> {
    const credential = this.options.credentials(env);
    if (!credential) throw new PncpCredentialMissing(env);
    const { response } = await this.call(
      env,
      'GET',
      `/v1/usuarios?login=${encodeURIComponent(credential.login)}`,
    );
    if (response.status >= 400) {
      throw new PncpAuthError(
        `consulta do usuário recusada (HTTP ${response.status})`,
        response.status,
      );
    }
    return parseUser(response.text, credential.login);
  }

  async domain(env: PncpEnvironment, domain: PncpApiDomain): Promise<PncpDomainValue[]> {
    const res = await this.publicGet(env, PNCP_DOMAIN_ENDPOINTS[domain]);
    if (res.status >= 400) throw new Error(`tabela ${domain}: HTTP ${res.status}`);
    return parseDomain(res.text);
  }
}

/** O manual diz "lista", mas o exemplo traz um objeto: aceita os dois formatos. */
export function parseUser(text: string, login: string): PncpUser {
  const data = JSON.parse(text) as unknown;
  const list = Array.isArray(data) ? data : [data];
  const raw = (list.find(
    (u) => (u as { login?: string }).login?.toLowerCase() === login.toLowerCase(),
  ) ?? list[0]) as
    | { id?: number; login?: string; entesAutorizados?: { cnpj?: string; razaoSocial?: string }[] }
    | undefined;
  if (!raw) throw new Error('usuário da plataforma não encontrado no PNCP');
  return {
    id: typeof raw.id === 'number' ? raw.id : null,
    login: raw.login ?? login,
    entesAutorizados: (raw.entesAutorizados ?? [])
      .filter((e) => typeof e.cnpj === 'string')
      .map((e) => ({ cnpj: e.cnpj!.toUpperCase(), razaoSocial: e.razaoSocial ?? null })),
  };
}

export function parseDomain(text: string): PncpDomainValue[] {
  const data = JSON.parse(text) as unknown;
  const list = Array.isArray(data) ? data : [];
  return list
    .map((item) => {
      const r = item as { id?: unknown; codigo?: unknown; nome?: unknown; statusAtivo?: unknown };
      const code = r.id ?? r.codigo;
      if (code === undefined || code === null || typeof r.nome !== 'string') return null;
      return { code: String(code), name: r.nome, active: r.statusAtivo !== false };
    })
    .filter((v): v is PncpDomainValue => v !== null);
}

/** Mensagem legível de uma resposta de erro do PNCP (o formato varia entre serviços). */
export function pncpErrorMessage(res: HttpResponse): string {
  try {
    const body = JSON.parse(res.text) as Record<string, unknown> | unknown[];
    if (Array.isArray(body)) {
      return body
        .map((e) =>
          typeof e === 'string' ? e : ((e as { message?: string }).message ?? JSON.stringify(e)),
        )
        .join('; ')
        .slice(0, 2000);
    }
    const parts = [body.message, body.mensagem, body.error, body.detail, body.title].filter(
      (p): p is string => typeof p === 'string' && p.length > 0,
    );
    const errors = (body.errors ?? body.erros) as unknown;
    if (Array.isArray(errors)) {
      for (const e of errors) {
        parts.push(
          typeof e === 'string'
            ? e
            : ((e as { message?: string; mensagem?: string }).message ??
                (e as { mensagem?: string }).mensagem ??
                JSON.stringify(e)),
        );
      }
    }
    if (parts.length) return [...new Set(parts)].join('; ').slice(0, 2000);
  } catch {
    // corpo não JSON
  }
  return (res.text || `HTTP ${res.status}`).slice(0, 2000);
}
