import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import {
  PNCP_MAPPED_DOMAINS,
  pncpAuthorizationInputSchema,
  pncpConnectionUpdateSchema,
  pncpHealthCheckRequestSchema,
  pncpMappingUpdateSchema,
  pncpRevokeSchema,
  type PncpAuthorization,
  type PncpConnection,
  type PncpDomainName,
  type PncpDomainValue,
  type PncpEnvironmentName,
  type PncpHealthCheck,
  type PncpMappingRow,
  type PncpMappings,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { PNCP_ENVIRONMENTS, PNCP_MANUAL_VERSION } from '@nexmind/shared/pncp';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { mapConstraint } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { OutboxService } from '../../../core/outbox/outbox.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';

export const PNCP_READ = 'contracts:pncp:read';
export const PNCP_CONFIGURE = 'contracts:pncp:configure';

/** Eventos lidos pelo worker (fila `integrations`). */
export const PNCP_EVENTS = {
  healthCheck: 'contracts.pncp.health_check_requested',
  domainsRefresh: 'contracts.pncp.domains_refresh_requested',
  operationAuthorized: 'contracts.pncp.operation_authorized',
} as const;

const iso = (v: unknown): string | null =>
  v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v);

interface ConnectionRow extends Record<string, unknown> {
  environment: PncpEnvironmentName;
  status: PncpConnection['status'];
  active: boolean;
  production_enabled_at: Date | null;
  segregate_production: boolean;
  last_check_at: Date | null;
  last_check_status: PncpConnection['lastCheckStatus'];
  last_success_at: Date | null;
  last_failure_at: Date | null;
  consecutive_failures: number;
  notes: string | null;
}

const toConnection = (r: ConnectionRow | undefined): PncpConnection => {
  const environment = r?.environment ?? 'treinamento';
  return {
    configured: !!r,
    environment,
    status: r?.status ?? 'nao_configurado',
    active: r?.active ?? false,
    productionEnabled: !!r?.production_enabled_at,
    productionEnabledAt: iso(r?.production_enabled_at),
    segregateProduction: r?.segregate_production ?? true,
    lastCheckAt: iso(r?.last_check_at),
    lastCheckStatus: r?.last_check_status ?? null,
    lastSuccessAt: iso(r?.last_success_at),
    lastFailureAt: iso(r?.last_failure_at),
    consecutiveFailures: r?.consecutive_failures ?? 0,
    notes: r?.notes ?? null,
    manualVersion: PNCP_MANUAL_VERSION,
    portalUrl: PNCP_ENVIRONMENTS[environment].portal,
  };
};

const CONNECTION_SELECT = sql`
  select environment, status, active, production_enabled_at, segregate_production, last_check_at,
    last_check_status, last_success_at, last_failure_at, consecutive_failures, notes
  from core.integration_connections where connector = 'pncp'`;

/** Ambiente em uso pelo cliente (treinamento até a liberação de produção). */
export async function pncpEnvironment(tx: Transaction): Promise<PncpEnvironmentName> {
  const { rows } = await tx.execute<{ environment: PncpEnvironmentName }>(
    sql`select environment from core.integration_connections where connector = 'pncp'`,
  );
  return rows[0]?.environment ?? 'treinamento';
}

/**
 * Configuração do conector PNCP do cliente: ambiente em uso, autorização de cada entidade para a
 * plataforma publicar em seu nome, teste de conexão, tabelas de domínio e correspondências. A
 * credencial é da plataforma e fica só no worker: a API nunca a vê nem a devolve.
 */
@ApiTags('Integração PNCP')
@Controller({ path: 'pncp', version: '1' })
@RequireModule('contracts.pncp')
export class PncpSettingsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // ------------------------------------------------------------------------------ conexão

  @Get('connection')
  @RequirePermission(PNCP_READ)
  connection(@CurrentTenant() tenant: TenantRequestContext): Promise<PncpConnection> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<ConnectionRow>(CONNECTION_SELECT);
      return toConnection(rows[0]);
    });
  }

  @Put('connection')
  @RequirePermission(PNCP_CONFIGURE)
  updateConnection(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PncpConnection> {
    const body = parseBody(pncpConnectionUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: before } = await tx.execute<ConnectionRow>(
        sql`${CONNECTION_SELECT} for update`,
      );
      if (body.environment === 'producao' && !before[0]?.production_enabled_at) {
        throw new ProblemException(
          'conflict',
          'Produção ainda não foi liberada pela equipe NexMind para este cliente. Conclua os testes em treinamento e peça a liberação.',
        );
      }
      try {
        if (!before[0]) {
          await tx.execute(sql`
            insert into core.integration_connections
              (tenant_id, connector, environment, active, segregate_production, notes, status,
               created_by, updated_by)
            values (${tenant.tenantId}, 'pncp', ${body.environment ?? 'treinamento'},
              ${body.active ?? true}, ${body.segregateProduction ?? true}, ${body.notes ?? null},
              ${body.active === false ? 'desativado' : 'nao_configurado'},
              ${tenant.userId}, ${tenant.userId})`);
        } else {
          const changingEnv =
            body.environment !== undefined && body.environment !== before[0].environment;
          await tx.execute(sql`
            update core.integration_connections set
              environment = coalesce(${body.environment ?? null}, environment),
              active = coalesce(${body.active ?? null}::boolean, active),
              segregate_production = coalesce(${body.segregateProduction ?? null}::boolean,
                segregate_production),
              notes = ${body.notes === undefined ? sql`notes` : sql`${body.notes}`},
              status = case
                when not coalesce(${body.active ?? null}::boolean, active) then 'desativado'
                when ${changingEnv} or status = 'desativado' then 'nao_configurado'
                else status end,
              updated_by = ${tenant.userId}
            where connector = 'pncp'`);
        }
      } catch (error) {
        mapConstraint(error, {
          integration_connections_production_check: {
            field: 'environment',
            message: 'produção ainda não foi liberada pela equipe NexMind',
          },
        });
      }
      await this.audit.record(tx, tenant, {
        action: 'pncp.connection.updated',
        entityType: 'integration_connection',
        entityId: undefined,
        before: before[0] ? { ...toConnection(before[0]) } : null,
        after: body as Record<string, unknown>,
      });
      const { rows } = await tx.execute<ConnectionRow>(CONNECTION_SELECT);
      return toConnection(rows[0]);
    });
  }

  // ---------------------------------------------------------------------- autorizações

  @Get('authorizations')
  @RequirePermission(PNCP_READ)
  authorizations(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query('includeRevoked') includeRevoked?: string,
  ): Promise<{ items: PncpAuthorization[] }> {
    return this.tenantDb.run(tenant, async (tx) => ({
      items: await this.loadAuthorizations(tx, includeRevoked === 'true'),
    }));
  }

  @Post('authorizations')
  @RequirePermission(PNCP_CONFIGURE)
  createAuthorization(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PncpAuthorization> {
    const body = parseBody(pncpAuthorizationInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: org } = await tx.execute<{ id: string }>(
        sql`select id from core.organizations where id = ${body.organizationId}`,
      );
      if (!org[0]) throw new ProblemException('notFound', 'Entidade não encontrada.');
      if (body.fileId) {
        const { rows: file } = await tx.execute<{ status: string }>(
          sql`select status from core.files where id = ${body.fileId}`,
        );
        if (file[0]?.status !== 'stored') {
          throw new ProblemException('validation', 'Verifique os campos informados.', {
            errors: [
              { field: 'fileId', message: 'arquivo não encontrado ou ainda em verificação' },
            ],
          });
        }
      }
      let id: string;
      try {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.pncp_authorizations
            (tenant_id, organization_id, basis, basis_description, file_id, responsible_name,
             authorized_on, created_by, updated_by)
          values (${tenant.tenantId}, ${body.organizationId}, ${body.basis},
            ${body.basisDescription}, ${body.fileId ?? null}, ${body.responsibleName},
            ${body.authorizedOn}, ${tenant.userId}, ${tenant.userId})
          returning id`);
        id = rows[0]!.id;
      } catch (error) {
        mapConstraint(error, {
          pncp_authorizations_active_key: {
            conflict: true,
            message:
              'Esta entidade já tem autorização ativa. Revogue a atual antes de registrar outra.',
          },
        });
      }
      await this.audit.record(tx, tenant, {
        action: 'pncp.authorization.created',
        entityType: 'pncp_authorization',
        entityId: id,
        after: body as Record<string, unknown>,
      });
      return (await this.loadAuthorizations(tx, true)).find((a) => a.id === id)!;
    });
  }

  @Post('authorizations/:id/revoke')
  @RequirePermission(PNCP_CONFIGURE)
  revokeAuthorization(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PncpAuthorization> {
    const body = parseBody(pncpRevokeSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        update contracts.pncp_authorizations
        set revoked_at = now(), revoked_reason = ${body.reason}, updated_by = ${tenant.userId}
        where id = ${id} and revoked_at is null
        returning id`);
      if (!rows[0]) throw new ProblemException('notFound', 'Autorização ativa não encontrada.');
      await this.audit.record(tx, tenant, {
        action: 'pncp.authorization.revoked',
        entityType: 'pncp_authorization',
        entityId: id,
        after: { reason: body.reason },
      });
      return (await this.loadAuthorizations(tx, true)).find((a) => a.id === id)!;
    });
  }

  private async loadAuthorizations(
    tx: Transaction,
    includeRevoked: boolean,
  ): Promise<PncpAuthorization[]> {
    const { rows } = await tx.execute<Record<string, unknown>>(sql`
      select a.id, a.organization_id, o.name as organization_name, o.cnpj, a.basis,
        a.basis_description, a.file_id, a.responsible_name, a.authorized_on::text as authorized_on,
        a.verified_treinamento_at, a.verified_producao_at, a.revoked_at, a.revoked_reason,
        a.created_at
      from contracts.pncp_authorizations a
      join core.organizations o on o.tenant_id = a.tenant_id and o.id = a.organization_id
      ${includeRevoked ? sql`` : sql`where a.revoked_at is null`}
      order by a.revoked_at nulls first, o.name, a.created_at desc`);
    return rows.map((r) => ({
      id: r.id as string,
      organizationId: r.organization_id as string,
      organizationName: r.organization_name as string,
      cnpj: r.cnpj as string,
      basis: r.basis as PncpAuthorization['basis'],
      basisDescription: r.basis_description as string,
      fileId: (r.file_id as string | null) ?? null,
      responsibleName: r.responsible_name as string,
      authorizedOn: r.authorized_on as string,
      verifiedTreinamentoAt: iso(r.verified_treinamento_at),
      verifiedProducaoAt: iso(r.verified_producao_at),
      revokedAt: iso(r.revoked_at),
      revokedReason: (r.revoked_reason as string | null) ?? null,
      createdAt: iso(r.created_at)!,
    }));
  }

  // ------------------------------------------------------------------ teste de conexão

  @Post('health-checks')
  @RequirePermission(PNCP_CONFIGURE)
  requestHealthCheck(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PncpHealthCheck> {
    const body = parseBody(pncpHealthCheckRequestSchema, raw ?? {});
    return this.tenantDb.run(tenant, async (tx) => {
      const current = await pncpEnvironment(tx);
      const environment = body.environment ?? current;
      if (environment === 'producao') {
        const { rows } = await tx.execute<{ ok: boolean }>(sql`
          select production_enabled_at is not null as ok
          from core.integration_connections where connector = 'pncp'`);
        if (!rows[0]?.ok) {
          throw new ProblemException(
            'conflict',
            'O teste em produção só é feito depois da liberação pela equipe NexMind.',
          );
        }
      }
      const { rows: pending } = await tx.execute<{ id: string }>(sql`
        select id from core.integration_health_checks
        where connector = 'pncp' and environment = ${environment} and status = 'pendente'
          and created_at > now() - interval '5 minutes'
        limit 1`);
      if (pending[0]) {
        throw new ProblemException(
          'conflict',
          'Já há um teste de conexão em andamento. Aguarde o resultado.',
        );
      }
      await tx.execute(sql`
        insert into core.integration_connections (tenant_id, connector, created_by, updated_by)
        values (${tenant.tenantId}, 'pncp', ${tenant.userId}, ${tenant.userId})
        on conflict (tenant_id, connector) do nothing`);
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into core.integration_health_checks
          (tenant_id, connector, environment, status, requested_by)
        values (${tenant.tenantId}, 'pncp', ${environment}, 'pendente', ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      await this.outbox.publish(tx, tenant, PNCP_EVENTS.healthCheck, { checkId: id });
      await this.audit.record(tx, tenant, {
        action: 'pncp.health_check.requested',
        entityType: 'integration_health_check',
        entityId: id,
        after: { environment },
      });
      return (await this.loadChecks(tx, id))[0]!;
    });
  }

  @Get('health-checks')
  @RequirePermission(PNCP_READ)
  healthChecks(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ items: PncpHealthCheck[] }> {
    return this.tenantDb.run(tenant, async (tx) => ({ items: await this.loadChecks(tx) }));
  }

  private async loadChecks(tx: Transaction, id?: string): Promise<PncpHealthCheck[]> {
    const { rows } = await tx.execute<Record<string, unknown>>(sql`
      select id, environment, status, result, api_ok, login_ok, authorized_ok, authorized_cnpjs,
        message, http_status, duration_ms, created_at, finished_at
      from core.integration_health_checks
      where connector = 'pncp' ${id ? sql`and id = ${id}` : sql``}
      order by created_at desc
      limit 20`);
    return rows.map((r) => ({
      id: r.id as string,
      environment: r.environment as PncpEnvironmentName,
      status: r.status as PncpHealthCheck['status'],
      result: (r.result as PncpHealthCheck['result']) ?? null,
      apiOk: (r.api_ok as boolean | null) ?? null,
      loginOk: (r.login_ok as boolean | null) ?? null,
      authorizedOk: (r.authorized_ok as boolean | null) ?? null,
      authorizedCnpjs: (r.authorized_cnpjs as Record<string, boolean> | null) ?? {},
      message: (r.message as string | null) ?? null,
      httpStatus: (r.http_status as number | null) ?? null,
      durationMs: (r.duration_ms as number | null) ?? null,
      createdAt: iso(r.created_at)!,
      finishedAt: iso(r.finished_at),
    }));
  }

  // ---------------------------------------------------------------------------- domínios

  @Get('domains')
  @RequirePermission(PNCP_READ)
  domains(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query('environment') environment?: string,
  ): Promise<{ environment: PncpEnvironmentName; items: PncpDomainValue[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const env =
        environment === 'producao' || environment === 'treinamento'
          ? environment
          : await pncpEnvironment(tx);
      const { rows } = await tx.execute<Record<string, unknown>>(sql`
        select domain, code, name, active, source, fetched_at
        from contracts.pncp_domain_values where environment = ${env}
        order by domain, active desc, case when code ~ '^[0-9]+$' then code::int end, code`);
      return {
        environment: env,
        items: rows.map((r) => ({
          domain: r.domain as PncpDomainName,
          code: r.code as string,
          name: r.name as string,
          active: r.active as boolean,
          source: r.source as 'api' | 'manual',
          fetchedAt: iso(r.fetched_at)!,
        })),
      };
    });
  }

  @Post('domains/refresh')
  @RequirePermission(PNCP_CONFIGURE)
  refreshDomains(@CurrentTenant() tenant: TenantRequestContext): Promise<{ requested: true }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const environment = await pncpEnvironment(tx);
      await this.outbox.publish(tx, tenant, PNCP_EVENTS.domainsRefresh, { environment });
      return { requested: true as const };
    });
  }

  // ---------------------------------------------------------------------- correspondências

  @Get('mappings')
  @RequirePermission(PNCP_READ)
  mappings(@CurrentTenant() tenant: TenantRequestContext): Promise<PncpMappings> {
    return this.tenantDb.run(tenant, (tx) => this.loadMappings(tx));
  }

  @Put('mappings')
  @RequirePermission(PNCP_CONFIGURE)
  updateMapping(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PncpMappings> {
    const body = parseBody(pncpMappingUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const locals = await this.localValues(tx, body.domain);
      if (!locals.has(body.localValue)) {
        throw new ProblemException('validation', 'Verifique os campos informados.', {
          errors: [{ field: 'localValue', message: 'valor local desconhecido' }],
        });
      }
      if (body.pncpCode === null) {
        await tx.execute(sql`
          delete from contracts.pncp_domain_mappings
          where domain = ${body.domain} and local_value = ${body.localValue}`);
      } else {
        const env = await pncpEnvironment(tx);
        const { rows } = await tx.execute<{ active: boolean }>(sql`
          select active from contracts.pncp_domain_values
          where environment = ${env} and domain = ${body.domain} and code = ${body.pncpCode}`);
        if (!rows[0]?.active) {
          throw new ProblemException('validation', 'Verifique os campos informados.', {
            errors: [
              {
                field: 'pncpCode',
                message:
                  'código não encontrado na tabela do PNCP deste ambiente; atualize os domínios',
              },
            ],
          });
        }
        await tx.execute(sql`
          insert into contracts.pncp_domain_mappings
            (tenant_id, domain, local_value, pncp_code, created_by, updated_by)
          values (${tenant.tenantId}, ${body.domain}, ${body.localValue}, ${body.pncpCode},
            ${tenant.userId}, ${tenant.userId})
          on conflict (tenant_id, domain, local_value)
          do update set pncp_code = excluded.pncp_code, updated_by = excluded.updated_by`);
      }
      await this.audit.record(tx, tenant, {
        action: 'pncp.mapping.updated',
        entityType: 'pncp_domain_mapping',
        entityId: undefined,
        after: body as Record<string, unknown>,
      });
      return this.loadMappings(tx);
    });
  }

  /** Valores locais de cada domínio: listas fixas e as categorias de contrato do cliente. */
  private async localValues(tx: Transaction, domain: string): Promise<Map<string, string>> {
    const def = PNCP_MAPPED_DOMAINS[domain as keyof typeof PNCP_MAPPED_DOMAINS];
    if (!def) return new Map();
    if (def.local) return new Map(Object.entries(def.local));
    const { rows } = await tx.execute<{ id: string; name: string }>(sql`
      select id, name from contracts.contract_categories where active order by name`);
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async loadMappings(tx: Transaction): Promise<PncpMappings> {
    const environment = await pncpEnvironment(tx);
    const { rows: saved } = await tx.execute<{
      domain: string;
      local_value: string;
      pncp_code: string;
      name: string | null;
      active: boolean | null;
    }>(sql`
      select m.domain, m.local_value, m.pncp_code, v.name, v.active
      from contracts.pncp_domain_mappings m
      left join contracts.pncp_domain_values v
        on v.environment = ${environment} and v.domain = m.domain and v.code = m.pncp_code`);
    const byKey = new Map(saved.map((s) => [`${s.domain}/${s.local_value}`, s]));
    const items: PncpMappingRow[] = [];
    for (const domain of Object.keys(PNCP_MAPPED_DOMAINS) as (keyof typeof PNCP_MAPPED_DOMAINS)[]) {
      for (const [value, label] of await this.localValues(tx, domain)) {
        const hit = byKey.get(`${domain}/${value}`);
        items.push({
          domain,
          localValue: value,
          localLabel: label,
          pncpCode: hit?.pncp_code ?? null,
          pncpName: hit?.name ?? null,
          valid: !!hit?.active,
        });
      }
    }
    return { environment, items, missing: items.filter((i) => !i.valid).length };
  }
}
