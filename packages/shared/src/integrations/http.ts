/**
 * Cliente HTTP das integrações externas (fase 11).
 *
 * - Só fala com hosts da lista fixa de cada conector: nenhuma URL vem da tela (SSRF).
 * - Tempo-limite por requisição e limite de taxa próprio por host.
 * - Classifica a falha: antes do envio (nada chegou ao destino, pode repetir) ou depois do envio
 *   (resultado incerto: em uma inclusão, repetir pode duplicar o registro).
 * - Devolve resumos de requisição e resposta sem segredo, sem arquivo e com CPF mascarado, para o
 *   histórico de tentativas.
 */

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpRequest {
  method: HttpMethod;
  url: string;
  headers?: Record<string, string>;
  /** Corpo JSON (serializado em UTF-8). */
  json?: unknown;
  /** Corpo multipart; os arquivos não entram no resumo. */
  form?: FormData;
  timeoutMs?: number;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
  durationMs: number;
}

/** Fase em que a falha ocorreu. `after_send`: o destino pode ter recebido e processado. */
export type FailurePhase = 'before_send' | 'after_send';

export class HttpFailure extends Error {
  constructor(
    message: string,
    readonly phase: FailurePhase,
    readonly kind: 'timeout' | 'network' | 'blocked_host' | 'rate_limited',
    readonly durationMs: number,
  ) {
    super(message);
    this.name = 'HttpFailure';
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface HttpClientOptions {
  allowedHosts: readonly string[];
  timeoutMs: number;
  /** Requisições por segundo por host (limite próprio; o destino não publica limite). */
  ratePerSecond?: number;
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Códigos de erro de rede que garantem que nada foi enviado ao destino. */
const BEFORE_SEND_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UND_ERR_CONNECT_TIMEOUT',
]);

function errorCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let i = 0; i < 4 && current; i++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export class HttpClient {
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly nextSlot = new Map<string, number>();

  constructor(private readonly options: HttpClientOptions) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Confere o host contra a lista fixa; https obrigatório. */
  assertAllowed(url: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new HttpFailure('endereço inválido', 'before_send', 'blocked_host', 0);
    }
    if (parsed.protocol !== 'https:' || !this.options.allowedHosts.includes(parsed.host)) {
      throw new HttpFailure(
        `host não permitido para esta integração: ${parsed.host}`,
        'before_send',
        'blocked_host',
        0,
      );
    }
    if (parsed.username || parsed.password) {
      throw new HttpFailure('endereço com credencial embutida', 'before_send', 'blocked_host', 0);
    }
    return parsed;
  }

  private async throttle(host: string): Promise<void> {
    const rate = this.options.ratePerSecond;
    if (!rate || rate <= 0) return;
    const interval = 1000 / rate;
    const now = this.now();
    const slot = Math.max(now, this.nextSlot.get(host) ?? 0);
    this.nextSlot.set(host, slot + interval);
    if (slot > now) await this.sleep(slot - now);
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    const url = this.assertAllowed(req.url);
    await this.throttle(url.host);
    const timeoutMs = req.timeoutMs ?? this.options.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers: Record<string, string> = { accept: 'application/json, */*', ...req.headers };
    let body: string | FormData | undefined;
    if (req.json !== undefined) {
      headers['content-type'] = 'application/json; charset=utf-8';
      body = JSON.stringify(req.json);
    } else if (req.form) {
      body = req.form;
    }
    const started = this.now();
    try {
      const res = await this.fetchImpl(url.toString(), {
        method: req.method,
        headers,
        body,
        signal: controller.signal,
        redirect: 'manual',
      });
      const text = await res.text();
      const out: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        out[key.toLowerCase()] = value;
      });
      return { status: res.status, headers: out, text, durationMs: this.now() - started };
    } catch (err) {
      const durationMs = this.now() - started;
      const code = errorCode(err);
      if (controller.signal.aborted) {
        throw new HttpFailure(
          `tempo esgotado após ${timeoutMs} ms`,
          // Sem resposta no prazo: a requisição pode ter chegado ao destino.
          'after_send',
          'timeout',
          durationMs,
        );
      }
      if (code && BEFORE_SEND_CODES.has(code)) {
        throw new HttpFailure(`falha de conexão (${code})`, 'before_send', 'network', durationMs);
      }
      throw new HttpFailure(
        `conexão interrompida${code ? ` (${code})` : ''}`,
        'after_send',
        'network',
        durationMs,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

const CPF = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const SECRET_KEYS = /^(authorization|senha|password|token|access_token|refresh_token|secret)$/i;

/** Mascara CPF (mantém os dois últimos dígitos) em qualquer texto. */
export function maskCpf(text: string): string {
  return text.replace(CPF, (m) => {
    const digits = m.replace(/\D/g, '');
    // CNPJ não casa (14 dígitos); só CPF com 11 dígitos é mascarado.
    return digits.length === 11 ? `***.***.***-${digits.slice(9)}` : m;
  });
}

/**
 * Resumo seguro de um valor para o histórico: tira segredos, mascara CPF dos fornecedores
 * pessoa física e corta textos longos (o objeto do contrato pode ter 5.120 caracteres).
 */
export function summarize(value: unknown, maxString = 500, depth = 0): unknown {
  if (depth > 6) return '…';
  if (typeof value === 'string') {
    const masked = maskCpf(value);
    return masked.length > maxString ? `${masked.slice(0, maxString)}… (${masked.length})` : masked;
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, 50).map((v) => summarize(v, maxString, depth + 1));
    return value.length > 50 ? [...items, `… +${value.length - 50}`] : items;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEYS.test(k) ? '***' : summarize(v, maxString, depth + 1);
    }
    return out;
  }
  return value;
}

/** Cabeçalhos de resposta que valem guardar (nunca o token). */
export function summarizeHeaders(headers: Record<string, string>): Record<string, string> {
  const keep = ['location', 'content-type', 'date', 'x-request-id'];
  return Object.fromEntries(Object.entries(headers).filter(([k]) => keep.includes(k)));
}

/** Corpo de resposta para o histórico: JSON resumido quando der, senão texto cortado. */
export function summarizeBody(text: string, maxString = 2000): unknown {
  if (!text) return null;
  try {
    return summarize(JSON.parse(text), maxString);
  } catch {
    return summarize(text, maxString);
  }
}

/**
 * Valor de cabeçalho em ISO-8859-1 (exigência do PNCP para cabeçalhos). Acentos do português
 * cabem no Latin-1 e passam como estão; caracteres fora dele (travessão, aspas curvas, emoji)
 * viram o equivalente simples ou são retirados, para o envio não falhar.
 */
export function latin1Header(value: string, max?: number): string {
  const replacements: Record<string, string> = {
    '–': '-',
    '—': '-',
    '‘': "'",
    '’': "'",
    '“': '"',
    '”': '"',
    '…': '...',
    ' ': ' ',
  };
  let out = '';
  for (const ch of value.normalize('NFC')) {
    if (replacements[ch] !== undefined) out += replacements[ch];
    else if (ch === '\r' || ch === '\n' || ch === '\t') out += ' ';
    else if (ch.codePointAt(0)! <= 0xff) out += ch;
    else {
      const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      out += [...base].every((c) => c.codePointAt(0)! <= 0xff) ? base : '';
    }
  }
  out = out.replace(/\s+/g, ' ').trim();
  return max ? out.slice(0, max) : out;
}
