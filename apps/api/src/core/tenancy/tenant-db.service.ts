import { Inject, Injectable } from '@nestjs/common';
import { type Database, type Transaction, withTenantContext } from '@nexmind/database';
import { DB } from '../../infra/database/database.module';
import type { TenantRequestContext } from '../auth/auth.types';

/**
 * Único caminho para consultar dados institucionais: abre a transação com o contexto do órgão
 * (RLS) já definido. O `TenantRequestContext` vem do `TenancyGuard`, nunca do corpo da requisição.
 */
@Injectable()
export class TenantDb {
  constructor(@Inject(DB) private readonly db: Database) {}

  run<T>(ctx: TenantRequestContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenantContext(
      this.db,
      { tenantId: ctx.tenantId, userId: ctx.userId, correlationId: ctx.correlationId },
      work,
    );
  }
}
