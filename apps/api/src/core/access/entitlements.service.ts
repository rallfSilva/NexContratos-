import { Injectable } from '@nestjs/common';
import type { TenantLimitCode } from '@nexmind/contracts';
import { sql, type Transaction } from '@nexmind/database';
import { ProblemException } from '../../common/problem/problem.exception';

export interface LimitStatus {
  code: TenantLimitCode;
  /** Nulo: sem limite contratado. */
  limit: number | null;
  used: number;
  /** Percentual usado (0 a 100+), nulo sem limite. */
  percent: number | null;
}

export const LIMIT_CODES: readonly TenantLimitCode[] = [
  'users',
  'storage_bytes',
  'ai_monthly_cents',
];

const LIMIT_MESSAGE: Record<TenantLimitCode, string> = {
  users: 'O órgão atingiu o número de usuários contratado. Fale com a NexMind para ampliar.',
  storage_bytes: 'O órgão atingiu o armazenamento contratado. Fale com a NexMind para ampliar.',
  ai_monthly_cents: 'O órgão atingiu o teto mensal contratado do NexMind AI.',
};

/**
 * Direitos de uso do órgão (fase 14, entrega 3). Única fonte das regras comerciais: módulo
 * habilitado (`core.module_enabled`, usado pelo ModuleGuard), limites contratados e a situação do
 * cliente (somente leitura quando suspenso, no TenancyGuard).
 *
 * Tudo é lido do banco na transação do pedido, com o RLS do órgão. Não há cache: se o banco
 * falha, o pedido falha, e nada é liberado por falha.
 */
@Injectable()
export class EntitlementsService {
  async limit(tx: Transaction, tenantId: string, code: TenantLimitCode): Promise<LimitStatus> {
    const { rows } = await tx.execute<{ lim: string | null; used: string }>(
      sql`select core.effective_limit(${tenantId}, ${code})::text as lim,
                 core.limit_usage(${tenantId}, ${code})::text as used`,
    );
    return toStatus(code, rows[0]?.lim ?? null, rows[0]?.used ?? '0');
  }

  async limits(tx: Transaction, tenantId: string): Promise<LimitStatus[]> {
    return Promise.all(LIMIT_CODES.map((c) => this.limit(tx, tenantId, c)));
  }

  /**
   * Recusa (409 `limitReached`) quando `increment` passaria do limite. Trava por órgão e limite
   * até o fim da transação, para dois convites ao mesmo tempo não passarem juntos.
   */
  async assertLimit(
    tx: Transaction,
    tenantId: string,
    code: TenantLimitCode,
    increment: number,
  ): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`nexmind:limit:${code}:${tenantId}`}, 0))`,
    );
    const s = await this.limit(tx, tenantId, code);
    if (s.limit !== null && s.used + increment > s.limit) {
      throw new ProblemException('limitReached', LIMIT_MESSAGE[code], {
        limit: code,
        used: s.used,
        max: s.limit,
      });
    }
  }
}

export function toStatus(code: TenantLimitCode, lim: string | null, used: string): LimitStatus {
  const limit = lim === null ? null : Number(lim);
  const u = Number(used);
  return {
    code,
    limit,
    used: u,
    percent: limit === null ? null : limit === 0 ? 100 : Math.floor((u / limit) * 100),
  };
}
