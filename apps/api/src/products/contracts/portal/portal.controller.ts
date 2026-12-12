import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type PortalContractDetail,
  type PortalContractSummary,
  type PortalHome,
  type PortalMe,
  type PortalRecentShare,
  type PortalSharedDocument,
  type PortalSharedInstrument,
  type PortalSharedMeasurement,
  type PortalSharedOccurrence,
  type PortalProfile,
  portalSessionSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import type { Request, Response } from 'express';
import { AllowWhenReadOnly, Portal } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AccessLogService } from '../../../core/audit/access-log.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { RateLimit } from '../../../core/rate-limit/rate-limit.guard';
import { FilesService } from '../../../core/files/files.service';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { PortalAccess } from './portal-access.service';
import { readPortalSettings } from './portal-settings';

interface ContractRow extends Record<string, unknown> {
  id: string;
  number: string;
  object: string;
  status: string;
  starts_on: string;
  ends_on: string;
  organization_name: string;
  profile: PortalProfile;
  grant_valid_until: string | null;
  process_number: string | null;
  supplier_name: string;
  global_value: string;
  managing_unit: string | null;
}

const toSummary = (r: ContractRow): PortalContractSummary => ({
  id: r.id,
  number: r.number,
  object: r.object,
  status: r.status,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  organizationName: r.organization_name,
  profile: r.profile,
  grantValidUntil: r.grant_valid_until,
});

/**
 * Dados básicos do contrato. Valor e unidade vêm na consulta, mas só saem na resposta quando o
 * órgão liga a opção (configuração do portal).
 */
const CONTRACT_COLUMNS = sql`
  c.id, c.number, c.object, c.status, c.starts_on::text as starts_on, c.ends_on::text as ends_on,
  o.name as organization_name, g.profile, g.valid_until::text as grant_valid_until,
  c.process_number, s.name as supplier_name, c.global_value::text as global_value,
  ou.name as managing_unit`;

const CONTRACT_FROM = sql`
  from contracts.portal_contract_grants g
  join contracts.contracts c on c.tenant_id = g.tenant_id and c.id = g.contract_id
  join core.organizations o on o.tenant_id = c.tenant_id and o.id = c.organization_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  left join core.organizational_units ou
    on ou.tenant_id = c.tenant_id and ou.id = c.managing_unit_id`;

/** Disponibilização ativa do registro (o que não foi marcado não aparece). */
const shared = (type: string, alias: string, contractId: string) => sql`
  join contracts.portal_shares ps on ps.tenant_id = ${sql.raw(alias)}.tenant_id
    and ps.resource_type = ${type} and ps.resource_id = ${sql.raw(alias)}.id
    and ps.contract_id = ${contractId} and ps.revoked_at is null`;

/**
 * Portal do Contratado: a pessoa externa vê só os contratos concedidos a ela. Toda consulta parte
 * das concessões da própria conta e passa por `contracts.portal_can_access`.
 */
@ApiTags('Portal do Contratado')
@Controller({ path: 'portal', version: '1' })
@RateLimit('portal')
export class PortalController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PortalAccess,
    private readonly accessLogs: AccessLogService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  /** Quem é a pessoa e em quais órgãos ela tem conta. */
  @Get('me')
  @Portal({ tenant: false })
  me(@Req() req: Request): PortalMe {
    const accounts = req.portalAccounts ?? [];
    const first = accounts[0];
    if (!first) throw new ProblemException('identityUnknown');
    return {
      fullName: first.fullName,
      email: first.email,
      accounts: accounts.map((a) => ({
        tenantSlug: a.tenantSlug,
        tenantName: a.tenantName,
        status: a.accountStatus as PortalMe['accounts'][number]['status'],
      })),
    };
  }

  /** Registra a entrada no portal ou a troca de órgão (log de acesso). */
  @Post('session')
  @HttpCode(204)
  @Portal()
  @AllowWhenReadOnly()
  async session(@Req() req: Request, @Body() raw: unknown): Promise<void> {
    const body = parseBody(portalSessionSchema, raw ?? {});
    await this.accessLogs.record({
      event: body.event,
      tenantId: req.portal?.tenantId,
      portalAccountId: req.portal?.accountId,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      correlationId: typeof req.id === 'string' ? req.id : undefined,
    });
  }

  @Get('contracts')
  @Portal()
  contracts(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ items: PortalContractSummary[] }> {
    const accountId = tenant.external?.accountId;
    if (!accountId) throw new ProblemException('forbidden');
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<ContractRow>(sql`
        select ${CONTRACT_COLUMNS} ${CONTRACT_FROM}
        where g.account_id = ${accountId} and g.revoked_at is null
          and contracts.portal_can_access(${accountId}, g.contract_id)
        order by c.ends_on desc, c.number`);
      return { items: rows.map(toSummary) };
    });
  }

  /** Início: contratos concedidos, vigências perto do fim e últimas disponibilizações. */
  @Get('home')
  @Portal()
  home(@CurrentTenant() tenant: TenantRequestContext): Promise<PortalHome> {
    const accountId = tenant.external?.accountId;
    if (!accountId) throw new ProblemException('forbidden');
    return this.tenantDb.run(tenant, async (tx) => {
      const settings = await readPortalSettings(tx);
      const { rows } = await tx.execute<ContractRow>(sql`
        select ${CONTRACT_COLUMNS} ${CONTRACT_FROM}
        where g.account_id = ${accountId} and g.revoked_at is null
          and contracts.portal_can_access(${accountId}, g.contract_id)
        order by c.ends_on desc, c.number`);
      const contracts = rows.map(toSummary);
      const today = new Date().toISOString().slice(0, 10);
      const limit = new Date(Date.now() + settings.warningDays * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const { rows: recent } = await tx.execute<{
        contract_id: string;
        contract_number: string;
        resource_type: PortalRecentShare['resourceType'];
        title: string;
        shared_at: Date;
      }>(sql`
        select ps.contract_id, c.number as contract_number, ps.resource_type,
          case ps.resource_type
            when 'document' then (select d.title from contracts.contract_documents d
              where d.id = ps.resource_id and d.deleted_at is null and d.status <> 'cancelled')
            when 'occurrence' then (select 'Ocorrência ' || o.number || '/' || o.year
              from contracts.contract_occurrences o where o.id = ps.resource_id)
            when 'measurement' then (select 'Medição ' || m.number || '/' || m.year
              from contracts.contract_measurements m where m.id = ps.resource_id)
            when 'instrument' then (select case i.kind when 'termo_aditivo' then 'Termo aditivo'
                when 'apostila' then 'Apostila' else 'Registro de alteração' end
                || case when i.number > 0 then ' nº ' || i.number else '' end
              from contracts.contract_instruments i
              where i.id = ps.resource_id and i.status = 'formalizado')
          end as title,
          ps.shared_at
        from contracts.portal_shares ps
        join contracts.contracts c on c.tenant_id = ps.tenant_id and c.id = ps.contract_id
        where ps.revoked_at is null
          and exists (select 1 from contracts.portal_contract_grants g
            where g.account_id = ${accountId} and g.contract_id = ps.contract_id
              and g.revoked_at is null)
          and contracts.portal_can_access(${accountId}, ps.contract_id)
        order by ps.shared_at desc
        limit 30`);
      return {
        contracts,
        recent: recent
          .filter((r) => r.title !== null)
          .slice(0, 10)
          .map((r) => ({
            contractId: r.contract_id,
            contractNumber: r.contract_number,
            resourceType: r.resource_type,
            title: r.title,
            sharedAt: new Date(r.shared_at).toISOString(),
          })),
        endingSoon: contracts
          .filter((c) => c.endsOn >= today && c.endsOn <= limit)
          .map((c) => ({ id: c.id, number: c.number, endsOn: c.endsOn })),
        warningDays: settings.warningDays,
      };
    });
  }

  @Get('contracts/:id')
  @Portal()
  contract(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalContractDetail> {
    const accountId = tenant.external?.accountId;
    if (!accountId) throw new ProblemException('forbidden');
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.contractOr404(tx, req, id);
      const { rows } = await tx.execute<ContractRow>(sql`
        select ${CONTRACT_COLUMNS} ${CONTRACT_FROM}
        where g.account_id = ${accountId} and g.contract_id = ${id} and g.revoked_at is null`);
      const r = rows[0];
      if (!r) throw new ProblemException('notFound', 'Contrato não encontrado.');
      const settings = await readPortalSettings(tx);
      const detail: PortalContractDetail = {
        ...toSummary(r),
        processNumber: r.process_number,
        supplierName: r.supplier_name,
        tenantName: tenant.tenantName,
        ...(await this.sharedRecords(tx, id)),
      };
      if (settings.showValue) detail.globalValue = r.global_value;
      if (settings.showUnit) detail.managingUnit = r.managing_unit;
      if (settings.showManager || settings.showInspectors) {
        const { rows: people } = await tx.execute<{ role: string; full_name: string }>(sql`
          select d.role, u.full_name
          from contracts.contract_designations d
          join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
          join core.users u on u.id = m.user_id
          where d.contract_id = ${id} and d.revoked_at is null and not d.is_substitute
            and d.starts_on <= current_date and (d.ends_on is null or d.ends_on >= current_date)
          order by u.full_name`);
        if (settings.showManager) {
          detail.manager = people.find((p) => p.role === 'manager')?.full_name ?? null;
        }
        if (settings.showInspectors) {
          detail.inspectors = people.filter((p) => p.role !== 'manager').map((p) => p.full_name);
        }
      }
      return detail;
    });
  }

  /**
   * Baixa um documento disponibilizado. Inexistente, não disponibilizado e de outro contrato dão o
   * mesmo 404.
   */
  @Get('contracts/:id/documents/:documentId/file')
  @Portal()
  async document(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      await this.access.contractOr404(tx, req, id);
      const { rows } = await tx.execute<{ file_id: string }>(sql`
        select d.file_id from contracts.contract_documents d ${shared('document', 'd', id)}
        where d.id = ${documentId} and d.contract_id = ${id} and d.deleted_at is null
          and d.status <> 'cancelled'`);
      if (!rows[0]) throw new ProblemException('notFound', 'Documento não encontrado.');
      await this.audit.record(tx, tenant, {
        action: 'portal_document.downloaded',
        entityType: 'contract_document',
        entityId: documentId,
        after: { contractId: id },
      });
      return this.files.open(tx, rows[0].file_id);
    });
    res.setHeader('content-type', file.mimeType);
    res.setHeader('content-length', String(file.sizeBytes));
    res.setHeader(
      'content-disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'no-store');
    return new StreamableFile(file.stream);
  }

  /** Só o que o órgão marcou como disponibilizado, com dados resumidos (nada de nota interna). */
  private async sharedRecords(tx: Transaction, contractId: string) {
    const { rows: documents } = await tx.execute<{
      id: string;
      kind: string;
      title: string;
      document_date: string | null;
      version: number;
      status: string;
      shared_at: Date;
    }>(sql`
      select d.id, d.kind, d.title, d.document_date::text as document_date, d.version, d.status,
        ps.shared_at
      from contracts.contract_documents d ${shared('document', 'd', contractId)}
      where d.contract_id = ${contractId} and d.deleted_at is null and d.status <> 'cancelled'
      order by ps.shared_at desc`);
    const { rows: occurrences } = await tx.execute<{
      id: string;
      number: number;
      year: number;
      type: string;
      description: string;
      identified_on: string;
      due_on: string | null;
      status: string;
      shared_at: Date;
    }>(sql`
      select o.id, o.number, o.year, o.type, o.description, o.identified_on::text as identified_on,
        o.due_on::text as due_on, o.status, ps.shared_at
      from contracts.contract_occurrences o ${shared('occurrence', 'o', contractId)}
      where o.contract_id = ${contractId} and o.status <> 'cancelada'
      order by o.identified_on desc`);
    const { rows: measurements } = await tx.execute<{
      id: string;
      number: number;
      year: number;
      period_start: string;
      period_end: string;
      status: string;
      return_reason: string | null;
      shared_at: Date;
    }>(sql`
      select m.id, m.number, m.year, m.period_start::text as period_start,
        m.period_end::text as period_end, m.status,
        case when m.status = 'devolvida' then coalesce(m.decision_opinion, m.status_reason) end
          as return_reason,
        ps.shared_at
      from contracts.contract_measurements m ${shared('measurement', 'm', contractId)}
      where m.contract_id = ${contractId} and m.status not in ('rascunho', 'cancelada')
      order by m.period_end desc`);
    const { rows: instruments } = await tx.execute<{
      id: string;
      kind: string;
      number: number;
      summary: string | null;
      signed_on: string | null;
      effects_start_on: string;
      shared_at: Date;
    }>(sql`
      select i.id, i.kind, i.number, i.summary, i.signed_on::text as signed_on,
        i.effects_start_on::text as effects_start_on, ps.shared_at
      from contracts.contract_instruments i ${shared('instrument', 'i', contractId)}
      where i.contract_id = ${contractId} and i.status = 'formalizado'
      order by i.effects_start_on desc`);
    const at = (d: Date) => new Date(d).toISOString();
    return {
      documents: documents.map((d): PortalSharedDocument => ({
        id: d.id,
        kind: d.kind,
        title: d.title,
        documentDate: d.document_date,
        version: d.version,
        current: d.status === 'current',
        sharedAt: at(d.shared_at),
      })),
      occurrences: occurrences.map((o): PortalSharedOccurrence => ({
        id: o.id,
        code: `${o.number}/${o.year}`,
        type: o.type,
        description: o.description,
        identifiedOn: o.identified_on,
        dueOn: o.due_on,
        status: o.status,
        sharedAt: at(o.shared_at),
      })),
      measurements: measurements.map((m): PortalSharedMeasurement => ({
        id: m.id,
        code: `${m.number}/${m.year}`,
        periodStart: m.period_start,
        periodEnd: m.period_end,
        status: m.status,
        returnReason: m.return_reason,
        sharedAt: at(m.shared_at),
      })),
      instruments: instruments.map((i): PortalSharedInstrument => ({
        id: i.id,
        kind: i.kind,
        number: i.number,
        summary: i.summary,
        signedOn: i.signed_on,
        effectsStartOn: i.effects_start_on,
        sharedAt: at(i.shared_at),
      })),
    };
  }
}
