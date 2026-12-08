import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../infra/database/database.module';

export type AccessEvent =
  | 'login'
  | 'logout'
  | 'login_failed'
  | 'token_refresh'
  | 'support_access'
  | 'tenant_selected'
  | 'access_denied';

/** Logs de acesso. Antes da escolha do órgão, `tenantId` é nulo (política própria no banco). */
@Injectable()
export class AccessLogService {
  private readonly logger = new Logger(AccessLogService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Nunca derruba a requisição: falha de log de acesso é registrada e ignorada. */
  async record(entry: {
    event: AccessEvent;
    tenantId?: string | undefined;
    userId?: string | undefined;
    /** Conta externa do portal (fase 13). */
    portalAccountId?: string | undefined;
    /** Rota e recurso de um acesso negado; nunca o conteúdo da requisição. */
    details?: Record<string, unknown> | undefined;
    ip?: string | undefined;
    userAgent?: string | undefined;
    correlationId?: string | undefined;
  }): Promise<void> {
    try {
      // tenant_id e user_id vão no contexto da transação só para satisfazer a política de inserção.
      const client = await this.pool.connect();
      try {
        await client.query('begin');
        if (entry.tenantId)
          await client.query("select set_config('app.tenant_id', $1, true)", [entry.tenantId]);
        await client.query(
          `insert into core.access_logs
             (tenant_id, user_id, event, ip, user_agent, correlation_id, portal_account_id, details)
           values ($1, $2, $3, $4::inet, $5, $6, $7, $8::jsonb)`,
          [
            entry.tenantId ?? null,
            entry.userId ?? null,
            entry.event,
            entry.ip ?? null,
            entry.userAgent?.slice(0, 500) ?? null,
            entry.correlationId ?? null,
            entry.portalAccountId ?? null,
            entry.details ? JSON.stringify(entry.details) : null,
          ],
        );
        await client.query('commit');
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      this.logger.warn({ err: error }, 'não foi possível gravar o log de acesso');
    }
  }
}
