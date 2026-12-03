import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { IDEMPOTENCY_KEY_PATTERN } from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { ProblemException } from '../../../common/problem/problem.exception';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { isUniqueViolation } from '../shared';

/** Por quanto tempo um reenvio com a mesma chave devolve a resposta já dada. */
const TTL_HOURS = 24;

/**
 * `Idempotency-Key` nas rotas de criação: o celular em rede ruim reenvia a mesma requisição e
 * recebe a mesma resposta, sem criar outro registro. A chave vale por usuário e órgão; a mesma
 * chave com outro conteúdo é recusada. Roda na transação da própria ação, então a resposta só
 * fica guardada se a ação foi gravada.
 */
@Injectable()
export class IdempotencyService {
  async run<T extends object>(
    tx: Transaction,
    tenant: TenantRequestContext,
    key: string | undefined,
    scope: string,
    body: unknown,
    work: () => Promise<T>,
  ): Promise<T> {
    if (key === undefined || key === '') return work();
    if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
      throw new ProblemException('validation', 'Cabeçalho Idempotency-Key inválido.', {
        errors: [{ field: 'Idempotency-Key', message: 'use de 8 a 100 letras, números, - ou _' }],
      });
    }
    const requestHash = createHash('sha256')
      .update(scope)
      .update('\n')
      .update(JSON.stringify(body ?? null))
      .digest('hex');
    await tx.execute(sql`
      delete from contracts.idempotency_keys
      where user_id = ${tenant.userId} and key = ${key} and expires_at <= now()`);
    const { rows } = await tx.execute<{ request_hash: string; response_body: T }>(sql`
      select request_hash, response_body from contracts.idempotency_keys
      where user_id = ${tenant.userId} and key = ${key} and expires_at > now()`);
    const previous = rows[0];
    if (previous) {
      if (previous.request_hash !== requestHash) {
        throw new ProblemException(
          'conflict',
          'Esta chave de idempotência já foi usada em outra requisição.',
        );
      }
      return previous.response_body;
    }
    const result = await work();
    try {
      await tx.execute(sql`
        insert into contracts.idempotency_keys
          (tenant_id, user_id, key, request_hash, response_status, response_body, expires_at)
        values (${tenant.tenantId}, ${tenant.userId}, ${key}, ${requestHash}, 201,
          ${JSON.stringify(result)}::jsonb, now() + make_interval(hours => ${TTL_HOURS}))`);
    } catch (error) {
      if (isUniqueViolation(error, 'idempotency_keys_pkey')) {
        throw new ProblemException('conflict', 'A mesma requisição está sendo processada.');
      }
      throw error;
    }
    return result;
  }
}
