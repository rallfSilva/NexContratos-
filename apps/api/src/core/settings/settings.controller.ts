import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { sql } from '@nexmind/database';
import { z } from 'zod';
import { ProblemException } from '../../common/problem/problem.exception';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { parseBody, parseInput } from '../../common/validation/zod';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { OutboxService } from '../outbox/outbox.service';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

const keySchema = z
  .string()
  .regex(/^[a-z0-9_]+(\.[a-z0-9_]+)*$/, 'chave inválida')
  .max(100);
const updateBody = z.object({
  value: z.json(),
  reason: z.string().trim().min(10, 'informe o motivo (mínimo de 10 caracteres)').max(500),
});

/**
 * Chaves com endpoint próprio, que valida o conteúdo. Pela via genérica, alguém poderia apontar o
 * brasão para outro arquivo do órgão (uma evidência, por exemplo) e expô-lo a qualquer membro.
 */
const RESERVED_KEYS = new Set(['identidade.brasao', 'contratos.financeiro', 'contracts.portal']);

@Controller({ path: 'settings', version: '1' })
export class SettingsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  @Get()
  @RequirePermission('core:settings:read')
  list(@CurrentTenant() tenant: TenantRequestContext) {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        key: string;
        value: unknown;
        requires_local_validation: boolean;
      }>(sql`select key, value, requires_local_validation from core.tenant_settings order by key`);
      return {
        items: rows.map((r) => ({
          key: r.key,
          value: r.value,
          requiresLocalValidation: r.requires_local_validation,
        })),
      };
    });
  }

  /** Altera uma configuração do órgão. Exige motivo; grava auditoria e evento de integração. */
  @Put(':key')
  @RequirePermission('core:settings:update')
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('key') rawKey: string,
    @Body() raw: unknown,
  ) {
    const key = parseInput(keySchema, rawKey);
    if (RESERVED_KEYS.has(key)) {
      throw new ProblemException(
        'invalidState',
        'Esta configuração tem tela própria e não pode ser alterada por aqui.',
      );
    }
    const body = parseBody(updateBody, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ value: unknown }>(
        sql`select value from core.tenant_settings where key = ${key}`,
      );
      const before = rows[0]?.value;
      await tx.execute(sql`
        insert into core.tenant_settings (tenant_id, key, value, created_by, updated_by)
        values (${tenant.tenantId}, ${key}, ${JSON.stringify(body.value)}::jsonb, ${tenant.userId}, ${tenant.userId})
        on conflict (tenant_id, key)
        do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()
      `);
      await this.audit.record(tx, tenant, {
        action: before === undefined ? 'settings.created' : 'settings.updated',
        entityType: 'tenant_setting',
        before: before === undefined ? undefined : { key, value: before },
        after: { key, value: body.value },
        reason: body.reason,
      });
      await this.outbox.publish(tx, tenant, 'core.settings.updated', { key });
      return { key, value: body.value };
    });
  }
}
