import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CONTRACT_DOCUMENT_KINDS,
  INSTRUMENT_KINDS,
  MEASUREMENT_STATUS,
  OCCURRENCE_STATUS,
  type PortalContractSharing,
  type PortalSettings,
  type PortalShareCandidate,
  type PortalShareHistoryItem,
  type PortalShareResource,
  portalAccountActionSchema,
  portalSettingsUpdateSchema,
  portalShareInputSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { mapConstraint } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { PORTAL_MODULE } from './portal.guard';
import { PORTAL_SETTINGS_KEY, readPortalSettings } from './portal-settings';
import { PortalNotifier } from './portal-notify';

const label = (map: Record<string, string>, key: string) => map[key] ?? key;
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

interface CandidateRow extends Record<string, unknown> {
  resource_type: PortalShareResource;
  resource_id: string;
  kind: string | null;
  title: string | null;
  number: number | null;
  year: number | null;
  detail: string | null;
  date: string | null;
  status: string;
  share_id: string | null;
  shared_by: string | null;
  shared_at: Date | null;
}

interface HistoryRow extends Record<string, unknown> {
  id: string;
  resource_type: PortalShareResource;
  resource_id: string;
  shared_by: string | null;
  shared_at: Date;
  revoked_by: string | null;
  revoked_at: Date | null;
  revoke_reason: string | null;
}

/** Por que o registro não pode ser disponibilizado agora (mesmas regras do gatilho do banco). */
function blockedReason(r: CandidateRow): string | null {
  switch (r.resource_type) {
    case 'document':
      return r.status === 'cancelled' ? 'Documento cancelado.' : null;
    case 'occurrence':
      return r.status === 'cancelada' ? 'Ocorrência cancelada.' : null;
    case 'measurement':
      if (r.status === 'rascunho') return 'Medição em rascunho: registre antes.';
      return r.status === 'cancelada' ? 'Medição cancelada.' : null;
    case 'instrument':
      return r.status === 'formalizado' ? null : 'Só termo formalizado vai para o portal.';
  }
}

function titleOf(r: CandidateRow): { title: string; detail: string | null } {
  switch (r.resource_type) {
    case 'document':
      return {
        title: r.title ?? 'Documento',
        detail: label(CONTRACT_DOCUMENT_KINDS, r.kind ?? ''),
      };
    case 'occurrence':
      return {
        title: `Ocorrência ${r.number}/${r.year}`,
        detail: `${label(OCCURRENCE_STATUS, r.status)} · ${(r.detail ?? '').slice(0, 140)}`,
      };
    case 'measurement':
      return {
        title: `Medição ${r.number}/${r.year}`,
        detail: `${label(MEASUREMENT_STATUS, r.status)} · ${r.detail ?? ''}`,
      };
    case 'instrument':
      return {
        title: `${label(INSTRUMENT_KINDS, r.kind ?? '')}${r.number ? ` nº ${r.number}` : ''}`,
        detail: r.detail,
      };
  }
}

/** Registros do contrato que podem ir para o portal, com a disponibilização ativa de cada um. */
const CANDIDATES = (contractId: string) => sql`
  with active as (
    select s.id, s.resource_type, s.resource_id, u.full_name as shared_by, s.shared_at
    from contracts.portal_shares s left join core.users u on u.id = s.shared_by
    where s.contract_id = ${contractId} and s.revoked_at is null
  ), items as (
    select 'document'::text as resource_type, d.id as resource_id, d.kind, d.title,
      d.version as number, null::int as year, d.description as detail,
      d.document_date::text as date, d.status,
      1 as ord, d.created_at as sort
    from contracts.contract_documents d
    where d.contract_id = ${contractId} and d.deleted_at is null
      -- O que a própria contratada enviou já está com ela.
      and d.portal_account_id is null
      -- Sigiloso nem entra na lista: o título já seria informação restrita.
      and not exists (select 1 from contracts.document_index di
        where di.contract_document_id = d.id and di.access_level = 'sigiloso')
    union all
    select 'occurrence', o.id, o.type, null, o.number, o.year, o.description,
      o.identified_on::text, o.status, 2, o.created_at
    from contracts.contract_occurrences o where o.contract_id = ${contractId}
    union all
    select 'measurement', m.id, null, null, m.number, m.year,
      to_char(m.period_start, 'DD/MM/YYYY') || ' a ' || to_char(m.period_end, 'DD/MM/YYYY'),
      m.period_end::text, m.status, 3, m.created_at
    from contracts.contract_measurements m where m.contract_id = ${contractId}
    union all
    select 'instrument', i.id, i.kind, null, i.number, null, i.summary,
      i.effects_start_on::text, i.status, 4, i.created_at
    from contracts.contract_instruments i where i.contract_id = ${contractId}
  )
  select i.resource_type, i.resource_id, i.kind, i.title, i.number, i.year, i.detail, i.date,
    i.status, a.id as share_id, a.shared_by, a.shared_at
  from items i
  left join active a on a.resource_type = i.resource_type and a.resource_id = i.resource_id
  order by i.ord, i.sort desc`;

const SHARE_CONSTRAINTS = {
  portal_shares_active_key: { message: 'este registro já está disponibilizado', conflict: true },
  portal_shares_resource: {
    field: 'resourceId',
    message: 'o registro não é deste contrato ou não pode ser disponibilizado na situação atual',
  },
  portal_shares_revoked_final: { message: 'disponibilização já desfeita' },
};

/**
 * "Disponibilizar à contratada" e configuração do portal no órgão (fase 13, entrega 2). Nada
 * além dos dados básicos do contrato chega ao portal sem esta marcação explícita.
 */
@ApiTags('Portal do Contratado (gestão interna)')
@Controller({ version: '1' })
@RequireModule(PORTAL_MODULE)
export class PortalSharingController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly contractAccess: ContractAccess,
    private readonly notifier: PortalNotifier,
  ) {}

  @Get('contracts/:id/portal-sharing')
  @RequirePermission('contracts:portal:read')
  sharing(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<PortalContractSharing> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.contractAccess.findVisible(tx, tenant, contractId);
      const { rows } = await tx.execute<CandidateRow>(CANDIDATES(contractId));
      const titles = new Map<string, string>();
      const candidates: PortalShareCandidate[] = rows.map((r) => {
        const t = titleOf(r);
        titles.set(`${r.resource_type}:${r.resource_id}`, t.title);
        return {
          resourceType: r.resource_type,
          resourceId: r.resource_id,
          title: t.title,
          detail: t.detail,
          date: r.date,
          blockedReason: r.share_id ? null : blockedReason(r),
          share: r.share_id
            ? { id: r.share_id, sharedBy: r.shared_by, sharedAt: iso(r.shared_at)! }
            : null,
        };
      });
      const { rows: hist } = await tx.execute<HistoryRow>(sql`
        select s.id, s.resource_type, s.resource_id, su.full_name as shared_by, s.shared_at,
          ru.full_name as revoked_by, s.revoked_at, s.revoke_reason
        from contracts.portal_shares s
        left join core.users su on su.id = s.shared_by
        left join core.users ru on ru.id = s.revoked_by
        where s.contract_id = ${contractId}
        order by coalesce(s.revoked_at, s.shared_at) desc
        limit 100`);
      const history: PortalShareHistoryItem[] = hist.map((h) => ({
        id: h.id,
        resourceType: h.resource_type,
        resourceId: h.resource_id,
        title: titles.get(`${h.resource_type}:${h.resource_id}`) ?? 'Registro',
        sharedBy: h.shared_by,
        sharedAt: iso(h.shared_at)!,
        revokedBy: h.revoked_by,
        revokedAt: iso(h.revoked_at),
        revokeReason: h.revoke_reason,
      }));
      return { candidates, history };
    });
  }

  @Post('contracts/:id/portal-shares')
  @RequirePermission('contracts:portal:share')
  share(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(portalShareInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const contract = await this.contractAccess.lockForWrite(
        tx,
        tenant,
        contractId,
        'contracts:portal:share',
      );
      if (['draft', 'cancelled'].includes(contract.status)) {
        throw new ProblemException(
          'invalidState',
          'Contrato em rascunho ou cancelado não vai para o portal.',
        );
      }
      let id: string;
      try {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.portal_shares
            (tenant_id, contract_id, resource_type, resource_id, shared_by, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.resourceType}, ${body.resourceId},
            ${tenant.userId}, ${tenant.userId}, ${tenant.userId})
          returning id`);
        id = rows[0]!.id;
      } catch (error) {
        mapConstraint(error, SHARE_CONSTRAINTS);
      }
      await this.audit.record(tx, tenant, {
        action: 'portal_share.created',
        entityType: 'portal_share',
        entityId: id,
        after: { contractId, resourceType: body.resourceType, resourceId: body.resourceId },
      });
      if (body.resourceType === 'measurement') {
        const { rows: m } = await tx.execute<{ code: string }>(sql`
          select number || '/' || year as code from contracts.contract_measurements
          where id = ${body.resourceId}`);
        await this.notifier.toContractor(tx, tenant, {
          contractId,
          category: 'medicao',
          title: `Medição ${m[0]?.code ?? ''} disponibilizada no contrato ${contract.number}`,
          href: `/medicoes/${body.resourceId}`,
          key: `medicao:${id}`,
        });
      }
      return { id };
    });
  }

  @Post('portal-shares/:id/revoke')
  @RequirePermission('contracts:portal:share')
  unshare(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string }> {
    const body = parseBody(portalAccountActionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        contract_id: string;
        resource_type: string;
        resource_id: string;
        revoked_at: Date | null;
      }>(sql`
        select contract_id, resource_type, resource_id, revoked_at from contracts.portal_shares
        where id = ${id} for update`);
      const current = rows[0];
      if (!current) throw new ProblemException('notFound', 'Disponibilização não encontrada.');
      await this.contractAccess.lockForWrite(
        tx,
        tenant,
        current.contract_id,
        'contracts:portal:share',
      );
      if (current.revoked_at) {
        throw new ProblemException('invalidState', 'Esta disponibilização já foi desfeita.');
      }
      await tx.execute(sql`
        update contracts.portal_shares
        set revoked_at = now(), revoked_by = ${tenant.userId}, revoke_reason = ${body.reason},
            updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'portal_share.revoked',
        entityType: 'portal_share',
        entityId: id,
        before: {
          contractId: current.contract_id,
          resourceType: current.resource_type,
          resourceId: current.resource_id,
        },
        reason: body.reason,
      });
      return { id };
    });
  }

  @Get('portal-settings')
  @RequirePermission('contracts:portal:read')
  settings(@CurrentTenant() tenant: TenantRequestContext): Promise<PortalSettings> {
    return this.tenantDb.run(tenant, (tx) => readPortalSettings(tx));
  }

  /** Se os avisos por e-mail do portal saem neste órgão (a tela de configuração mostra). */
  @Get('portal-settings/email-status')
  @RequirePermission('contracts:portal:read')
  emailStatus(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ configured: boolean; available: boolean }> {
    return this.tenantDb.run(tenant, async (tx) => ({
      configured: this.notifier.emailConfigured,
      available: await this.notifier.emailAvailable(tx),
    }));
  }

  /** O que a contratada vê além dos dados básicos e por quanto tempo, com motivo e auditoria. */
  @Put('portal-settings')
  @RequirePermission('contracts:portal:manage')
  updateSettings(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PortalSettings> {
    const body = parseBody(portalSettingsUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await readPortalSettings(tx);
      await this.saveSettings(tx, tenant, body.settings);
      await this.audit.record(tx, tenant, {
        action: 'portal_settings.updated',
        entityType: 'tenant_setting',
        before: { key: PORTAL_SETTINGS_KEY, value: before },
        after: { key: PORTAL_SETTINGS_KEY, value: body.settings },
        reason: body.reason,
      });
      return body.settings;
    });
  }

  private async saveSettings(
    tx: Transaction,
    tenant: TenantRequestContext,
    value: PortalSettings,
  ): Promise<void> {
    await tx.execute(sql`
      insert into core.tenant_settings (tenant_id, key, value, created_by, updated_by)
      values (${tenant.tenantId}, ${PORTAL_SETTINGS_KEY}, ${JSON.stringify(value)}::jsonb,
        ${tenant.userId}, ${tenant.userId})
      on conflict (tenant_id, key)
      do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
  }
}
