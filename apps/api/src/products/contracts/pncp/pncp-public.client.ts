import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  HttpFailure,
  type HttpResponse,
  PncpClient,
  type PncpEnvironment,
} from '@nexmind/shared/pncp';
import { ProblemException } from '../../../common/problem/problem.exception';

/** Permite trocar o `fetch` nos testes (simulador do PNCP). */
export const PNCP_FETCH = Symbol('PNCP_FETCH');
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Cliente do PNCP da API, só para consultas públicas (contratação, contratos publicados e API de
 * Consultas). Não tem credencial: inclusão, retificação e exclusão ficam no worker.
 */
@Injectable()
export class PncpPublicClient {
  readonly client: PncpClient;

  constructor(@Optional() @Inject(PNCP_FETCH) fetchImpl?: FetchLike) {
    this.client = new PncpClient({
      credentials: () => null,
      timeoutMs: 20_000,
      ratePerSecond: 4,
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }

  /** GET público; 404 vira `null`; falha de rede ou 5xx vira 503 com mensagem clara. */
  async get(env: PncpEnvironment, path: string): Promise<unknown> {
    return this.read(() => this.client.publicGet(env, path));
  }

  async consulta(path: string, params: Record<string, string | number | undefined>) {
    return this.read(() => this.client.consulta(path, params));
  }

  private async read(call: () => Promise<HttpResponse>): Promise<unknown> {
    let res: HttpResponse;
    try {
      res = await call();
    } catch (err) {
      const detail = err instanceof HttpFailure ? err.message : 'falha de comunicação';
      throw new ProblemException(
        'unavailable',
        `O PNCP não respondeu (${detail}). Tente de novo em instantes.`,
      );
    }
    if (res.status === 404) return null;
    if (res.status === 204 || res.text.trim() === '') return null;
    if (res.status >= 500) {
      throw new ProblemException('unavailable', `O PNCP respondeu com erro (HTTP ${res.status}).`);
    }
    if (res.status >= 400) {
      throw new ProblemException('validation', `O PNCP recusou a consulta (HTTP ${res.status}).`);
    }
    try {
      return JSON.parse(res.text) as unknown;
    } catch {
      throw new ProblemException('unavailable', 'O PNCP devolveu uma resposta ilegível.');
    }
  }
}
