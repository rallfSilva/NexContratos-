import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { pncpProductionEnableSchema } from '@nexmind/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { Platform, PlatformPermission } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseInput } from '../../common/validation/zod';
import { PlatformAuditService } from './platform-audit.service';
import { PlatformDb } from './platform-db.service';

const idSchema = z.uuid();
const revokeSchema = z.object({ reason: z.string().trim().min(10).max(500) }).strict();

/**
 * Painel NexMind: situação do conector PNCP de cada cliente e liberação de produção. Produção só
 * é liberada depois dos testes em treinamento, com a evidência registrada; o órgão não consegue
 * liberar sozinho (gatilho `core.integration_production_guard`).
 */
@Platform()
@PlatformPermission('platform:tenants:read')
@Controller({ path: 'platform/integrations', version: '1' })
export class PlatformIntegrationsController {
  constructor(
    private readonly db: PlatformDb,
    private readonly audit: PlatformAuditService,
  ) {}

  @Get('pncp')
  async pncp() {
    const rows = await this.db.query<{
      tenant_id: string;
      tenant_name: string;
      environment: string;
      status: string;
      active: boolean;
      production_enabled_at: Date | null;
      production_enabled_by: string | null;
      last_check_at: Date | null;
      last_check_status: string | null;
      last_success_at: Date | null;
      consecutive_failures: number;
      treinamento_ok_at: Date | null;
    }>(`
      select c.tenant_id, t.name as tenant_name, c.environment, c.status, c.active,
        c.production_enabled_at, c.production_enabled_by, c.last_check_at, c.last_check_status,
        c.last_success_at, c.consecutive_failures,
        (select max(h.finished_at) from core.integration_health_checks h
          where h.tenant_id = c.tenant_id and h.connector = 'pncp'
            and h.environment = 'treinamento' and h.result = 'ok') as treinamento_ok_at
      from core.integration_connections c
      join core.tenants t on t.id = c.tenant_id
      where c.connector = 'pncp'
      order by t.name`);
    return {
      items: rows.map((r) => ({
        tenantId: r.tenant_id,
        tenantName: r.tenant_name,
        environment: r.environment,
        status: r.status,
        active: r.active,
        productionEnabledAt: r.production_enabled_at?.toISOString() ?? null,
        productionEnabledBy: r.production_enabled_by,
        lastCheckAt: r.last_check_at?.toISOString() ?? null,
        lastCheckStatus: r.last_check_status,
        lastSuccessAt: r.last_success_at?.toISOString() ?? null,
        consecutiveFailures: r.consecutive_failures,
        treinamentoConfirmedAt: r.treinamento_ok_at?.toISOString() ?? null,
      })),
    };
  }

  /** Libera produção para o cliente. Exige um teste completo em treinamento antes. */
  @Post('pncp/:tenantId/production')
  @PlatformPermission('platform:integrations:manage')
  async enableProduction(
    @Req() req: Request,
    @Param('tenantId') rawId: string,
    @Body() raw: unknown,
  ) {
    const tenantId = parseInput(idSchema, rawId);
    const body = parseBody(pncpProductionEnableSchema, raw);
    const [ready] = await this.db.query<{ ok: boolean }>(
      `select exists (select 1 from core.integration_health_checks
         where tenant_id = $1 and connector = 'pncp' and environment = 'treinamento'
           and result = 'ok') as ok`,
      [tenantId],
    );
    if (!ready?.ok) {
      throw new ProblemException(
        'conflict',
        'O cliente ainda não teve um teste de conexão completo em treinamento.',
      );
    }
    await this.db.transaction(async (tx) => {
      const rows = await tx.query<{ tenant_id: string }>(
        `update core.integration_connections
         set production_enabled_at = now(), production_enabled_by = $2, production_evidence = $3
         where tenant_id = $1 and connector = 'pncp' and production_enabled_at is null
         returning tenant_id`,
        [tenantId, req.platformUser!.email, body.evidence],
      );
      if (!rows[0])
        throw new ProblemException('conflict', 'Produção já liberada ou conector ausente.');
      await this.audit.record(tx, req, {
        tenantId,
        action: 'platform.pncp.production_enabled',
        entityType: 'integration_connections',
        entityId: tenantId,
        reason: body.evidence,
      });
    });
    return { tenantId, productionEnabled: true };
  }

  /** Retira a liberação: o cliente volta para treinamento. */
  @Post('pncp/:tenantId/production/revoke')
  @PlatformPermission('platform:integrations:manage')
  async revokeProduction(
    @Req() req: Request,
    @Param('tenantId') rawId: string,
    @Body() raw: unknown,
  ) {
    const tenantId = parseInput(idSchema, rawId);
    const body = parseBody(revokeSchema, raw);
    await this.db.transaction(async (tx) => {
      const rows = await tx.query<{ tenant_id: string }>(
        `update core.integration_connections
       set environment = 'treinamento', status = 'nao_configurado',
           production_enabled_at = null, production_enabled_by = null,
           production_evidence = coalesce(production_evidence, '') ||
             E'\\n[revogado em ' || to_char(now(), 'YYYY-MM-DD HH24:MI') || ' por ' || $2 || '] ' || $3
       where tenant_id = $1 and connector = 'pncp' and production_enabled_at is not null
       returning tenant_id`,
        [tenantId, req.platformUser!.email, body.reason],
      );
      if (!rows[0]) throw new ProblemException('notFound', 'Produção não está liberada.');
      await this.audit.record(tx, req, {
        tenantId,
        action: 'platform.pncp.production_revoked',
        entityType: 'integration_connections',
        entityId: tenantId,
        reason: body.reason,
      });
    });
    return { tenantId, productionEnabled: false };
  }
}
