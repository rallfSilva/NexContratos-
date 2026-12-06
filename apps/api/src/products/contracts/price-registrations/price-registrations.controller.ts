import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  PR_STATUSES,
  PR_STATUS_TRANSITIONS,
  priceRegistrationCreateSchema,
  priceRegistrationExtensionSchema,
  priceRegistrationListQuerySchema,
  priceRegistrationStatusSchema,
  priceRegistrationUpdateSchema,
  type AgencySphere,
  type PrItem,
  type PrParty,
  type PrPartyBalance,
  type PrPriceEntry,
  type PrQuantityEntry,
  type PrRole,
  type PrStatus,
  type PrSupplier,
  type PrTermEntry,
  type PriceRegistrationDetail,
  type PriceRegistrationListResult,
  type PriceRegistrationOverview,
  type PriceRegistrationSummary,
  type PrWriteResult,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { iso } from '../inspection/record-history';
import { likePattern, supplierDocument } from '../shared';
import {
  PR_CREATE,
  PR_MANAGE_ITEMS,
  PR_MANAGE_PARTIES,
  PR_READ,
  PR_UPDATE,
  PR_VALUE_READ,
  PriceRegistrationAccess,
  maxEndsOn,
  prGuard,
  registrationHistory,
} from './shared';

interface SummaryRow extends Record<string, unknown> {
  id: string;
  number: string;
  year: number;
  role: PrRole;
  status: PrStatus;
  object: string;
  organization_id: string;
  organization_name: string;
  manager_name: string;
  starts_on: string;
  ends_on: string;
  days_to_end: number | null;
  item_count: number;
  supplier_names: string[] | null;
  registered_value: string | null;
  available_value: string | null;
  consumed_value: string | null;
  allows_accession: boolean;
}

/** Valores por ata (preço vigente × quantidades das visões de saldo). */
const VALUES = sql`
  left join lateral (
    select count(*)::int as item_count,
      coalesce(sum(b.registered_quantity * b.unit_price), 0)::numeric(18, 2)::text as registered_value,
      coalesce(sum(b.available * b.unit_price), 0)::numeric(18, 2)::text as available_value,
      coalesce(sum(b.consumed * b.unit_price), 0)::numeric(18, 2)::text as consumed_value
    from contracts.price_registration_item_balances b
    where b.tenant_id = pr.tenant_id and b.price_registration_id = pr.id) v on true`;

const SUMMARY_SELECT = sql`
  select pr.id, pr.number, pr.year, pr.role, pr.status, pr.object, pr.organization_id,
    o.name as organization_name,
    coalesce(ea.name, o.name) as manager_name,
    pr.starts_on::text as starts_on, pr.ends_on::text as ends_on,
    case when pr.status in ('vigente', 'suspensa')
      then pr.ends_on - (now() at time zone 'America/Sao_Paulo')::date end as days_to_end,
    v.item_count, v.registered_value, v.available_value, v.consumed_value,
    (select array_agg(s.name order by rs.position desc, rs.classification)
     from contracts.price_registration_suppliers rs
     join contracts.suppliers s on s.tenant_id = rs.tenant_id and s.id = rs.supplier_id
     where rs.price_registration_id = pr.id and rs.position = 'titular') as supplier_names,
    pr.allows_accession
  from contracts.price_registrations pr
  join core.organizations o on o.tenant_id = pr.tenant_id and o.id = pr.organization_id
  left join contracts.external_agencies ea on ea.tenant_id = pr.tenant_id and ea.id = pr.manager_agency_id
  ${VALUES}`;

const toSummary = (r: SummaryRow, showValues: boolean): PriceRegistrationSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  role: r.role,
  status: r.status,
  object: r.object,
  organization: { id: r.organization_id, name: r.organization_name },
  managerName: r.manager_name,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  daysToEnd: r.days_to_end,
  itemCount: r.item_count,
  supplierNames: r.supplier_names ?? [],
  registeredValue: showValues ? r.registered_value : null,
  availableValue: showValues ? r.available_value : null,
  consumedValue: showValues ? r.consumed_value : null,
  allowsAccession: r.allows_accession,
});

/** Colunas editáveis da ata (nome na API → coluna). */
const COLUMNS: Record<string, string> = {
  number: 'number',
  year: 'year',
  organizationId: 'organization_id',
  managingUnitId: 'managing_unit_id',
  managerAgencyId: 'manager_agency_id',
  processNumber: 'process_number',
  object: 'object',
  procurementOrigin: 'procurement_origin',
  biddingModality: 'bidding_modality',
  biddingNumber: 'bidding_number',
  biddingYear: 'bidding_year',
  judgmentCriterion: 'judgment_criterion',
  legalRegime: 'legal_regime',
  regulation: 'regulation',
  irpNumber: 'irp_number',
  irpStartsOn: 'irp_starts_on',
  irpEndsOn: 'irp_ends_on',
  signedOn: 'signed_on',
  pncpPublishedOn: 'pncp_published_on',
  startsOn: 'starts_on',
  endsOn: 'ends_on',
  allowsAccession: 'allows_accession',
  pncpControlNumber: 'pncp_control_number',
  pncpUrl: 'pncp_url',
  pncpPurchaseCnpj: 'pncp_purchase_cnpj',
  pncpPurchaseYear: 'pncp_purchase_year',
  pncpPurchaseSequence: 'pncp_purchase_sequence',
  notes: 'notes',
};

/** Identidade e vigência da ata não mudam depois da entrada em vigor. */
const LOCKED_AFTER_DRAFT = new Set([
  'number',
  'year',
  'organizationId',
  'managerAgencyId',
  'legalRegime',
  'procurementOrigin',
  'startsOn',
  'endsOn',
]);

/** Parte do órgão cliente criada com a ata, conforme o papel. */
const OWN_PARTY_KIND: Record<PrRole, string> = {
  gerenciador: 'gerenciador',
  participante: 'participante',
  aderente: 'nao_participante',
};

/**
 * Atas de registro de preços (fase 08, entrega 2): central com indicadores, cadastro em etapas,
 * situação, prorrogação e consulta dos livros e saldos. Itens, partes e fornecedores ficam em
 * `PriceRegistrationStructureController`.
 */
@ApiTags('Atas de registro de preços')
@Controller({ version: '1' })
@RequireModule('contracts.price_registration')
export class PriceRegistrationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: PriceRegistrationAccess,
  ) {}

  @Get('price-registrations')
  @RequirePermission(PR_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: Record<string, string>,
  ): Promise<PriceRegistrationListResult> {
    const q = parseQuery(priceRegistrationListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where = await this.filters(tx, tenant, q);
      const showValues = (await this.access.permissions(tx, tenant)).has(PR_VALUE_READ);
      const { rows: count } = await tx.execute<{ total: number }>(sql`
        select count(*)::int as total from contracts.price_registrations pr
        join core.organizations o on o.tenant_id = pr.tenant_id and o.id = pr.organization_id
        left join contracts.external_agencies ea on ea.tenant_id = pr.tenant_id and ea.id = pr.manager_agency_id
        where ${where}`);
      const { rows } = await tx.execute<SummaryRow>(sql`
        ${SUMMARY_SELECT}
        where ${where}
        order by case pr.status when 'vigente' then 0 when 'suspensa' then 1 when 'rascunho' then 2 else 3 end,
          pr.ends_on, pr.year desc, pr.number
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      return {
        items: rows.map((r) => toSummary(r, showValues)),
        total: count[0]!.total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  @Get('price-registrations/overview')
  @RequirePermission(PR_READ)
  overview(@CurrentTenant() tenant: TenantRequestContext): Promise<PriceRegistrationOverview> {
    return this.tenantDb.run(tenant, async (tx) => {
      const visible = await this.access.visibility(tx, tenant);
      const showValues = (await this.access.permissions(tx, tenant)).has(PR_VALUE_READ);
      const base = sql`contracts.price_registrations pr where pr.deleted_at is null and ${visible}`;
      const { rows: byStatus } = await tx.execute<{ status: PrStatus; total: number }>(sql`
        select pr.status, count(*)::int as total from ${base} group by pr.status order by pr.status`);
      const { rows: byRole } = await tx.execute<{ role: PrRole; total: number }>(sql`
        select pr.role, count(*)::int as total from ${base} and pr.status in ('vigente', 'suspensa')
        group by pr.role order by pr.role`);
      const { rows: expiring } = await tx.execute<{ in30: number; in60: number; in90: number }>(sql`
        select
          count(*) filter (where d <= 30)::int as in30,
          count(*) filter (where d <= 60)::int as in60,
          count(*) filter (where d <= 90)::int as in90
        from (select pr.ends_on - (now() at time zone 'America/Sao_Paulo')::date as d
              from ${base} and pr.status = 'vigente') x
        where d >= 0`);
      const { rows: values } = await tx.execute<{
        registered: string;
        consumed: string;
        available: string;
      }>(sql`
        select coalesce(sum(b.registered_quantity * b.unit_price), 0)::numeric(18, 2)::text as registered,
          coalesce(sum(b.consumed * b.unit_price), 0)::numeric(18, 2)::text as consumed,
          coalesce(sum(b.available * b.unit_price), 0)::numeric(18, 2)::text as available
        from contracts.price_registration_item_balances b
        join contracts.price_registrations pr on pr.tenant_id = b.tenant_id and pr.id = b.price_registration_id
        where pr.deleted_at is null and pr.status in ('vigente', 'suspensa') and ${visible}`);
      const { rows: open } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from contracts.price_registration_requests r
        join contracts.price_registrations pr on pr.tenant_id = r.tenant_id and pr.id = r.price_registration_id
        where pr.deleted_at is null and ${visible}
          and r.status in ('rascunho', 'em_instrucao', 'aguardando_gerenciador', 'aguardando_fornecedor', 'aguardando_decisao')`);
      return {
        byStatus,
        byRole,
        expiring: expiring[0] ?? { in30: 0, in60: 0, in90: 0 },
        values: showValues ? values[0]! : null,
        openRequests: open[0]!.n,
      };
    });
  }

  @Post('price-registrations')
  @RequirePermission(PR_CREATE)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(priceRegistrationCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.assertWriteScope(
        tx,
        tenant,
        PR_CREATE,
        body.organizationId,
        body.managingUnitId ?? null,
      );
      if (body.managerAgencyId) await this.assertAgency(tx, body.managerAgencyId);
      const fields = Object.keys(COLUMNS).filter(
        (k) => (body as Record<string, unknown>)[k] !== undefined,
      );
      const { rows } = await prGuard(
        tx.execute<{ id: string }>(sql`
          insert into contracts.price_registrations
            (tenant_id, role, ${sql.join(
              fields.map((k) => sql.raw(COLUMNS[k]!)),
              sql`, `,
            )}, created_by, updated_by)
          values (${tenant.tenantId}, ${body.role}, ${sql.join(
            fields.map((k) => sql`${(body as Record<string, unknown>)[k] ?? null}`),
            sql`, `,
          )}, ${tenant.userId}, ${tenant.userId})
          returning id`),
      );
      const id = rows[0]!.id;
      // Partes iniciais: o órgão cliente no seu papel e, se a ata é de outro órgão, o gerenciador.
      await tx.execute(sql`
        insert into contracts.price_registration_parties
          (tenant_id, price_registration_id, kind, organization_id, managing_unit_id, created_by, updated_by)
        values (${tenant.tenantId}, ${id}, ${OWN_PARTY_KIND[body.role]}, ${body.organizationId},
          ${body.managingUnitId ?? null}, ${tenant.userId}, ${tenant.userId})`);
      if (body.managerAgencyId) {
        await tx.execute(sql`
          insert into contracts.price_registration_parties
            (tenant_id, price_registration_id, kind, external_agency_id, created_by, updated_by)
          values (${tenant.tenantId}, ${id}, 'gerenciador', ${body.managerAgencyId},
            ${tenant.userId}, ${tenant.userId})`);
      }
      await this.audit.record(tx, tenant, {
        action: 'price_registration.created',
        entityType: 'price_registration',
        entityId: id,
        after: body as Record<string, unknown>,
      });
      return { id, warnings: this.termWarnings(body.legalRegime, body.startsOn, body.endsOn) };
    });
  }

  @Get('price-registrations/:id')
  @RequirePermission(PR_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PriceRegistrationDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Edição. No rascunho, tudo; depois, só dados complementares, sempre com motivo. */
  @Patch('price-registrations/:id')
  @RequirePermission(PR_UPDATE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(priceRegistrationUpdateSchema, raw) as Record<string, unknown>;
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.access.lockForWrite(tx, tenant, id, PR_UPDATE);
      const fields = Object.keys(COLUMNS).filter((k) => body[k] !== undefined);
      if (fields.length === 0) return { id, warnings: [] };
      const draft = before.status === 'rascunho';
      if (!draft) {
        const locked = fields.filter((k) => LOCKED_AFTER_DRAFT.has(k));
        if (locked.length > 0) {
          throw new ProblemException(
            'invalidState',
            'Depois da entrada em vigor, número, entidade, gerenciador, regime e vigência não mudam por edição (a vigência muda por prorrogação).',
          );
        }
        if (!body.reason || String(body.reason).length < 10) {
          fieldError('reason', 'informe o motivo da alteração (mínimo de 10 caracteres)');
        }
      }
      const { rows: current } = await tx.execute<{
        organization_id: string;
        managing_unit_id: string | null;
        manager_agency_id: string | null;
        role: PrRole;
        legal_regime: string;
        starts_on: string;
        ends_on: string;
      }>(sql`
        select organization_id, managing_unit_id, manager_agency_id, role, legal_regime,
          starts_on::text as starts_on, ends_on::text as ends_on
        from contracts.price_registrations where id = ${id}`);
      const cur = current[0]!;
      if (body.organizationId !== undefined || body.managingUnitId !== undefined) {
        await this.access.assertWriteScope(
          tx,
          tenant,
          PR_UPDATE,
          (body.organizationId as string | undefined) ?? cur.organization_id,
          body.managingUnitId === undefined
            ? cur.managing_unit_id
            : ((body.managingUnitId as string | null) ?? null),
        );
      }
      if (body.managerAgencyId !== undefined) {
        if ((cur.role === 'gerenciador') !== !body.managerAgencyId) {
          fieldError(
            'managerAgencyId',
            'informe o órgão gerenciador externo quando o órgão participa ou adere',
          );
        }
        if (body.managerAgencyId) await this.assertAgency(tx, body.managerAgencyId as string);
      }
      await prGuard(
        tx.execute(sql`
          update contracts.price_registrations set
            ${sql.join(
              fields.map((k) => sql`${sql.raw(COLUMNS[k]!)} = ${body[k] ?? null}`),
              sql`, `,
            )},
            version = version + 1, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      // As partes iniciais acompanham a entidade e o gerenciador corrigidos no rascunho.
      if (body.organizationId && body.organizationId !== cur.organization_id) {
        await prGuard(
          tx.execute(sql`
            update contracts.price_registration_parties
            set organization_id = ${body.organizationId as string}, updated_by = ${tenant.userId}
            where price_registration_id = ${id} and organization_id = ${cur.organization_id}`),
        );
      }
      if (body.managerAgencyId && body.managerAgencyId !== cur.manager_agency_id) {
        await prGuard(
          tx.execute(sql`
            update contracts.price_registration_parties
            set external_agency_id = ${body.managerAgencyId as string}, updated_by = ${tenant.userId}
            where price_registration_id = ${id} and kind = 'gerenciador'`),
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'price_registration.updated',
        entityType: 'price_registration',
        entityId: id,
        after: body,
        reason: (body.reason as string | undefined) ?? undefined,
      });
      return {
        id,
        warnings: this.termWarnings(
          (body.legalRegime as string | undefined) ?? cur.legal_regime,
          (body.startsOn as string | undefined) ?? cur.starts_on,
          (body.endsOn as string | undefined) ?? cur.ends_on,
        ),
      };
    });
  }

  /** Exclusão só no rascunho (exclusão lógica; ata em vigor sai por situação). */
  @Delete('price-registrations/:id')
  @RequirePermission(PR_UPDATE)
  @HttpCode(204)
  async remove(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_UPDATE);
      if (pr.status !== 'rascunho') {
        throw new ProblemException(
          'invalidState',
          'Só ata em rascunho é excluída; a ata em vigor é encerrada ou cancelada.',
        );
      }
      await tx.execute(sql`
        update contracts.price_registrations
        set deleted_at = now(), updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'price_registration.deleted',
        entityType: 'price_registration',
        entityId: id,
      });
    });
  }

  /** Entrada em vigor, suspensão, reativação, encerramento e cancelamento, com motivo. */
  @Post('price-registrations/:id/status')
  @RequirePermission(PR_UPDATE)
  changeStatus(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(priceRegistrationStatusSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_UPDATE);
      if (!PR_STATUS_TRANSITIONS[pr.status].includes(body.status)) {
        throw new ProblemException(
          'invalidState',
          `A ata não passa de "${PR_STATUSES[pr.status]}" para "${PR_STATUSES[body.status]}".`,
        );
      }
      if (pr.status === 'rascunho' && body.status === 'vigente') {
        const issues = await this.activationIssues(tx, id, pr.role);
        if (issues.length > 0) {
          throw new ProblemException('invalidState', 'A ata ainda não pode entrar em vigor.', {
            errors: issues.map((message) => ({ field: 'status', message })),
          });
        }
      }
      await prGuard(
        tx.execute(sql`
          update contracts.price_registrations
          set status = ${body.status}, status_reason = ${body.reason},
            version = version + 1, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'price_registration.status_changed',
        entityType: 'price_registration',
        entityId: id,
        before: { status: pr.status },
        after: { status: body.status },
        reason: body.reason,
      });
      const warnings: string[] = [];
      if (body.status === 'vigente' && pr.ends_on < (await this.today(tx))) {
        warnings.push('A vigência informada já terminou: confira as datas ou encerre a ata.');
      }
      return { id, warnings };
    });
  }

  /** Prorrogação (art. 84): estende a vigência, com prova de vantajosidade. */
  @Post('price-registrations/:id/extensions')
  @RequirePermission(PR_UPDATE)
  extend(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<PrWriteResult> {
    const body = parseBody(priceRegistrationExtensionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const pr = await this.access.lockForWrite(tx, tenant, id, PR_UPDATE);
      if (!['vigente', 'suspensa'].includes(pr.status)) {
        throw new ProblemException(
          'invalidState',
          `Só ata vigente ou suspensa é prorrogada (situação: ${PR_STATUSES[pr.status]}).`,
        );
      }
      const warnings: string[] = [];
      if (body.effectiveOn > pr.ends_on) {
        warnings.push(
          'A prorrogação foi registrada depois do fim da vigência: confira se o termo foi assinado a tempo.',
        );
      }
      const { rows } = await prGuard(
        tx.execute<{ id: string }>(sql`
          insert into contracts.price_registration_term_entries
            (tenant_id, price_registration_id, kind, ends_on, effective_on,
             justification, reason, created_by)
          values (${tenant.tenantId}, ${id}, 'prorrogacao', ${body.endsOn},
            ${body.effectiveOn}, ${body.justification}, 'Prorrogação da vigência', ${tenant.userId})
          returning id`),
      );
      await this.audit.record(tx, tenant, {
        action: 'price_registration.extended',
        entityType: 'price_registration',
        entityId: id,
        before: { endsOn: pr.ends_on },
        after: { endsOn: body.endsOn },
        reason: body.justification,
      });
      return { id: rows[0]!.id, warnings };
    });
  }

  @Get('price-registrations/:id/balances')
  @RequirePermission(PR_READ)
  balances(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ items: PrPartyBalance[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, id);
      const { rows } = await tx.execute<{
        item_id: string;
        party_id: string;
        distributed: string;
        reserved: string;
        consumed: string;
        cancelled: string;
        available: string;
      }>(sql`
        select b.item_id, b.party_id, b.distributed::text, b.reserved::text, b.consumed::text,
          b.cancelled::text, b.available::text
        from contracts.price_registration_party_balances b
        join contracts.price_registration_items i on i.tenant_id = b.tenant_id and i.id = b.item_id
        where b.price_registration_id = ${id}
          and (b.distributed <> 0 or b.reserved <> 0 or b.consumed <> 0 or b.cancelled <> 0)
        order by i.number, b.party_kind, b.party_id`);
      return {
        items: rows.map((r) => ({
          itemId: r.item_id,
          partyId: r.party_id,
          distributed: r.distributed,
          reserved: r.reserved,
          consumed: r.consumed,
          cancelled: r.cancelled,
          available: r.available,
        })),
      };
    });
  }

  @Get('price-registrations/:id/quantity-entries')
  @RequirePermission(PR_READ)
  quantityEntries(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('itemId') itemId?: string,
  ): Promise<{ items: PrQuantityEntry[] }> {
    if (itemId && !/^[0-9a-f-]{36}$/i.test(itemId)) fieldError('itemId', 'item inválido');
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, id);
      const { rows } = await tx.execute<{
        id: string;
        item_id: string;
        item_number: number;
        party_id: string;
        party_name: string;
        kind: PrQuantityEntry['kind'];
        quantity: string;
        effective_on: string;
        request_id: string | null;
        contract_id: string | null;
        contract_number: string | null;
        reason: string | null;
        created_at: Date;
      }>(sql`
        select e.id, e.item_id, i.number as item_number, e.party_id,
          coalesce(o.name, ea.name) as party_name, e.kind, e.quantity::text,
          e.effective_on::text as effective_on, e.request_id, e.contract_id,
          c.number as contract_number, e.reason, e.created_at
        from contracts.price_registration_quantity_entries e
        join contracts.price_registration_items i on i.tenant_id = e.tenant_id and i.id = e.item_id
        join contracts.price_registration_parties p on p.tenant_id = e.tenant_id and p.id = e.party_id
        left join core.organizations o on o.tenant_id = p.tenant_id and o.id = p.organization_id
        left join contracts.external_agencies ea on ea.tenant_id = p.tenant_id and ea.id = p.external_agency_id
        left join contracts.contracts c on c.tenant_id = e.tenant_id and c.id = e.contract_id
        where e.price_registration_id = ${id} ${itemId ? sql`and e.item_id = ${itemId}` : sql``}
        order by e.created_at, e.id
        limit 2000`);
      return {
        items: rows.map((r) => ({
          id: r.id,
          itemId: r.item_id,
          itemNumber: r.item_number,
          partyId: r.party_id,
          partyName: r.party_name,
          kind: r.kind,
          quantity: r.quantity,
          effectiveOn: r.effective_on,
          requestId: r.request_id,
          contractId: r.contract_id,
          contractNumber: r.contract_number,
          reason: r.reason,
          createdAt: iso(r.created_at)!,
        })),
      };
    });
  }

  @Get('price-registrations/:id/price-entries')
  @RequirePermission(PR_VALUE_READ)
  priceEntries(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ items: PrPriceEntry[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, id);
      const { rows } = await tx.execute<{
        id: string;
        item_id: string;
        item_number: number;
        kind: PrPriceEntry['kind'];
        unit_price: string;
        effective_on: string;
        request_id: string | null;
        reason: string | null;
        created_at: Date;
      }>(sql`
        select e.id, e.item_id, i.number as item_number, e.kind, e.unit_price::text as unit_price,
          e.effective_on::text as effective_on, e.request_id, e.reason, e.created_at
        from contracts.price_registration_price_entries e
        join contracts.price_registration_items i on i.tenant_id = e.tenant_id and i.id = e.item_id
        where e.price_registration_id = ${id}
        order by i.number, e.effective_on, e.created_at`);
      return {
        items: rows.map((r) => ({
          id: r.id,
          itemId: r.item_id,
          itemNumber: r.item_number,
          kind: r.kind,
          unitPrice: r.unit_price,
          effectiveOn: r.effective_on,
          requestId: r.request_id,
          reason: r.reason,
          createdAt: iso(r.created_at)!,
        })),
      };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async filters(
    tx: Transaction,
    tenant: TenantRequestContext,
    q: ReturnType<typeof priceRegistrationListQuerySchema.parse>,
  ): Promise<SQL> {
    const where: SQL[] = [sql`pr.deleted_at is null`, await this.access.visibility(tx, tenant)];
    if (q.organizationId) where.push(sql`pr.organization_id = ${q.organizationId}`);
    if (q.role) where.push(sql`pr.role = ${q.role}`);
    if (q.status) where.push(sql`pr.status = ${q.status}`);
    if (q.year) where.push(sql`pr.year = ${q.year}`);
    if (q.supplierId) {
      where.push(sql`exists (select 1 from contracts.price_registration_suppliers rs
        where rs.price_registration_id = pr.id and rs.supplier_id = ${q.supplierId})`);
    }
    if (q.expiringInDays) {
      where.push(sql`pr.status = 'vigente'
        and pr.ends_on between (now() at time zone 'America/Sao_Paulo')::date
          and (now() at time zone 'America/Sao_Paulo')::date + ${q.expiringInDays}::int`);
    }
    const term = likePattern(q.q);
    if (term) {
      where.push(sql`(pr.number ilike ${term} escape '\\' or pr.object ilike ${term} escape '\\'
        or pr.process_number ilike ${term} escape '\\' or ea.name ilike ${term} escape '\\'
        or exists (select 1 from contracts.price_registration_items i
          where i.price_registration_id = pr.id and i.description ilike ${term} escape '\\')
        or exists (select 1 from contracts.price_registration_suppliers rs
          join contracts.suppliers s on s.tenant_id = rs.tenant_id and s.id = rs.supplier_id
          where rs.price_registration_id = pr.id and s.name ilike ${term} escape '\\'))`);
    }
    return sql.join(where, sql` and `);
  }

  private async assertAgency(tx: Transaction, agencyId: string) {
    const { rows } = await tx.execute(sql`
      select 1 from contracts.external_agencies where id = ${agencyId} and active`);
    if (rows.length === 0) fieldError('managerAgencyId', 'órgão externo inexistente ou inativo');
  }

  private termWarnings(legalRegime: string, startsOn: string, endsOn: string): string[] {
    const max = maxEndsOn(legalRegime, startsOn);
    if (!max) return [];
    const oneYear = new Date(`${startsOn}T00:00:00Z`);
    oneYear.setUTCFullYear(oneYear.getUTCFullYear() + 1);
    oneYear.setUTCDate(oneYear.getUTCDate() - 1);
    if (endsOn > oneYear.toISOString().slice(0, 10)) {
      return [
        'A vigência original da ata é de um ano (art. 84 da Lei 14.133/2021); a extensão se faz por prorrogação.',
      ];
    }
    return [];
  }

  private async today(tx: Transaction): Promise<string> {
    const { rows } = await tx.execute<{ d: string }>(
      sql`select (now() at time zone 'America/Sao_Paulo')::date::text as d`,
    );
    return rows[0]!.d;
  }

  /** O que falta para a ata entrar em vigor (o banco confere de novo). */
  private async activationIssues(tx: Transaction, id: string, role: PrRole): Promise<string[]> {
    const issues: string[] = [];
    const { rows } = await tx.execute<{
      items: number;
      managers: number;
      titulars: number;
      without_supplier: number;
    }>(sql`
      select
        (select count(*)::int from contracts.price_registration_items where price_registration_id = ${id}) as items,
        (select count(*)::int from contracts.price_registration_parties
          where price_registration_id = ${id} and kind = 'gerenciador') as managers,
        (select count(*)::int from contracts.price_registration_suppliers
          where price_registration_id = ${id} and position = 'titular') as titulars,
        (select count(*)::int from contracts.price_registration_items i
          join contracts.price_registration_suppliers rs on rs.tenant_id = i.tenant_id and rs.id = i.registration_supplier_id
          where i.price_registration_id = ${id} and rs.position <> 'titular') as without_supplier`);
    const r = rows[0]!;
    if (r.items === 0) issues.push('Cadastre ao menos um item.');
    if (r.managers === 0) issues.push('Informe o órgão gerenciador.');
    if (r.titulars === 0) issues.push('Cadastre o fornecedor registrado (titular).');
    if (r.without_supplier > 0) {
      issues.push(`${r.without_supplier} item(ns) apontam fornecedor do cadastro de reserva.`);
    }
    if (role === 'gerenciador') {
      const { rows: bad } = await tx.execute<{
        number: number;
        registered: string;
        allocated: string;
      }>(sql`
        select i.number, i.registered_quantity::text as registered,
          coalesce(sum(a.quantity), 0)::text as allocated
        from contracts.price_registration_items i
        left join contracts.price_registration_item_allocations a on a.tenant_id = i.tenant_id and a.item_id = i.id
        where i.price_registration_id = ${id}
        group by i.id, i.number, i.registered_quantity
        having coalesce(sum(a.quantity), 0) <> i.registered_quantity
        order by i.number limit 10`);
      for (const b of bad) {
        issues.push(
          `Item ${b.number}: a distribuição (${Number(b.allocated)}) difere da quantidade registrada (${Number(b.registered)}).`,
        );
      }
    }
    return issues;
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<PriceRegistrationDetail> {
    const pr = await this.access.findVisible(tx, tenant, id);
    const perms = await this.access.permissions(tx, tenant);
    const showValues = perms.has(PR_VALUE_READ);
    const { rows } = await tx.execute<Record<string, unknown>>(sql`
      select pr.*, pr.starts_on::text as starts_on_t, pr.ends_on::text as ends_on_t,
        pr.irp_starts_on::text as irp_starts_on_t, pr.irp_ends_on::text as irp_ends_on_t,
        pr.signed_on::text as signed_on_t, pr.pncp_published_on::text as pncp_published_on_t,
        o.name as organization_name, ea.name as agency_name, ea.sphere as agency_sphere,
        ea.uf as agency_uf
      from contracts.price_registrations pr
      join core.organizations o on o.tenant_id = pr.tenant_id and o.id = pr.organization_id
      left join contracts.external_agencies ea on ea.tenant_id = pr.tenant_id and ea.id = pr.manager_agency_id
      where pr.id = ${id}`);
    const r = rows[0]!;
    const { rows: parties } = await tx.execute<{
      id: string;
      kind: PrParty['kind'];
      name: string;
      organization_id: string | null;
      external_agency_id: string | null;
      managing_unit_id: string | null;
      sphere: AgencySphere | null;
      uf: string | null;
      joined_on: string | null;
      notes: string | null;
      active: boolean;
    }>(sql`
      select p.id, p.kind, coalesce(o.name, ea.name) as name, p.organization_id,
        p.external_agency_id, p.managing_unit_id, ea.sphere, ea.uf,
        p.joined_on::text as joined_on, p.notes, p.active
      from contracts.price_registration_parties p
      left join core.organizations o on o.tenant_id = p.tenant_id and o.id = p.organization_id
      left join contracts.external_agencies ea on ea.tenant_id = p.tenant_id and ea.id = p.external_agency_id
      where p.price_registration_id = ${id}
      order by case p.kind when 'gerenciador' then 0 when 'participante' then 1 else 2 end, name`);
    const { rows: suppliers } = await tx.execute<{
      id: string;
      supplier_id: string;
      name: string;
      person_type: 'pj' | 'pf';
      document: string;
      position: PrSupplier['position'];
      classification: number;
      reserve_kind: PrSupplier['reserveKind'];
      status: PrSupplier['status'];
      status_reason: string | null;
      signed_on: string | null;
      notes: string | null;
    }>(sql`
      select rs.id, rs.supplier_id, s.name, s.person_type, s.document, rs.position,
        rs.classification, rs.reserve_kind, rs.status, rs.status_reason,
        rs.signed_on::text as signed_on, rs.notes
      from contracts.price_registration_suppliers rs
      join contracts.suppliers s on s.tenant_id = rs.tenant_id and s.id = rs.supplier_id
      where rs.price_registration_id = ${id}
      order by rs.position desc, rs.classification, s.name`);
    const { rows: items } = await tx.execute<{
      id: string;
      number: number;
      lot: string | null;
      catalog_code: string | null;
      description: string;
      unit: string;
      brand: string | null;
      model: string | null;
      specification: string | null;
      registration_supplier_id: string;
      supplier_name: string;
      region: string | null;
      registered_quantity: string;
      unit_price: string;
      status: PrItem['status'];
      status_reason: string | null;
      notes: string | null;
      data_origin: PrItem['dataOrigin'];
      allocations: { partyId: string; quantity: string }[] | null;
      distributed: string;
      accession_used: string;
      reserved: string;
      consumed: string;
      cancelled: string;
      available: string;
    }>(sql`
      select i.id, i.number, i.lot, i.catalog_code, i.description, i.unit, i.brand, i.model,
        i.specification, i.registration_supplier_id, s.name as supplier_name, i.region,
        i.registered_quantity::text as registered_quantity, i.unit_price::text as unit_price,
        i.status, i.status_reason, i.notes, i.data_origin,
        (select json_agg(json_build_object('partyId', a.party_id, 'quantity', a.quantity::text))
         from contracts.price_registration_item_allocations a where a.item_id = i.id) as allocations,
        b.distributed::text, b.accession_used::text, b.reserved::text, b.consumed::text,
        b.cancelled::text, b.available::text
      from contracts.price_registration_items i
      join contracts.price_registration_suppliers rs on rs.tenant_id = i.tenant_id and rs.id = i.registration_supplier_id
      join contracts.suppliers s on s.tenant_id = rs.tenant_id and s.id = rs.supplier_id
      join contracts.price_registration_item_balances b on b.tenant_id = i.tenant_id and b.item_id = i.id
      where i.price_registration_id = ${id}
      order by i.number`);
    const { rows: terms } = await tx.execute<{
      id: string;
      kind: PrTermEntry['kind'];
      starts_on: string | null;
      ends_on: string;
      effective_on: string;
      justification: string | null;
      reason: string | null;
      created_at: Date;
    }>(sql`
      select id, kind, starts_on::text as starts_on, ends_on::text as ends_on,
        effective_on::text as effective_on, justification, reason, created_at
      from contracts.price_registration_term_entries
      where price_registration_id = ${id} order by created_at, id`);
    const canWrite = (permission: string) =>
      perms.has(permission) &&
      this.access.canWrite(tx, tenant, permission, pr.organization_id, pr.managing_unit_id);
    const [update, manageItems, manageParties] = await Promise.all([
      canWrite(PR_UPDATE),
      canWrite(PR_MANAGE_ITEMS),
      canWrite(PR_MANAGE_PARTIES),
    ]);
    return {
      id: pr.id,
      number: pr.number,
      year: pr.year,
      role: pr.role,
      status: pr.status,
      statusReason: r.status_reason as string | null,
      organization: { id: pr.organization_id, name: r.organization_name as string },
      managingUnitId: pr.managing_unit_id,
      managerAgency: r.manager_agency_id
        ? {
            id: r.manager_agency_id as string,
            name: r.agency_name as string,
            sphere: r.agency_sphere as AgencySphere,
            uf: r.agency_uf as string | null,
          }
        : null,
      processNumber: r.process_number as string | null,
      object: r.object as string,
      procurementOrigin: r.procurement_origin as PriceRegistrationDetail['procurementOrigin'],
      biddingModality: r.bidding_modality as string | null,
      biddingNumber: r.bidding_number as string | null,
      biddingYear: r.bidding_year as number | null,
      judgmentCriterion: r.judgment_criterion as string | null,
      legalRegime: pr.legal_regime,
      regulation: r.regulation as string | null,
      irpNumber: r.irp_number as string | null,
      irpStartsOn: r.irp_starts_on_t as string | null,
      irpEndsOn: r.irp_ends_on_t as string | null,
      signedOn: r.signed_on_t as string | null,
      pncpPublishedOn: r.pncp_published_on_t as string | null,
      startsOn: pr.starts_on,
      endsOn: pr.ends_on,
      allowsAccession: r.allows_accession as boolean,
      pncpControlNumber: r.pncp_control_number as string | null,
      pncpUrl: r.pncp_url as string | null,
      pncpPurchaseCnpj: (r.pncp_purchase_cnpj as string | null) ?? null,
      pncpPurchaseYear: (r.pncp_purchase_year as number | null) ?? null,
      pncpPurchaseSequence: (r.pncp_purchase_sequence as number | null) ?? null,
      notes: r.notes as string | null,
      activatedAt: iso(r.activated_at as Date | null),
      maxEndsOn: maxEndsOn(pr.legal_regime, pr.starts_on),
      showValues,
      parties: parties.map((p) => ({
        id: p.id,
        kind: p.kind,
        name: p.name,
        organizationId: p.organization_id,
        externalAgencyId: p.external_agency_id,
        managingUnitId: p.managing_unit_id,
        sphere: p.sphere,
        uf: p.uf,
        joinedOn: p.joined_on,
        notes: p.notes,
        active: p.active,
      })),
      suppliers: suppliers.map((s) => ({
        id: s.id,
        supplierId: s.supplier_id,
        name: s.name,
        document: supplierDocument(s.person_type, s.document),
        position: s.position,
        classification: s.classification,
        reserveKind: s.reserve_kind,
        status: s.status,
        statusReason: s.status_reason,
        signedOn: s.signed_on,
        notes: s.notes,
      })),
      items: items.map((i) => ({
        id: i.id,
        number: i.number,
        lot: i.lot,
        catalogCode: i.catalog_code,
        description: i.description,
        unit: i.unit,
        brand: i.brand,
        model: i.model,
        specification: i.specification,
        registrationSupplierId: i.registration_supplier_id,
        supplierName: i.supplier_name,
        region: i.region,
        registeredQuantity: i.registered_quantity,
        unitPrice: showValues ? i.unit_price : null,
        status: i.status,
        statusReason: i.status_reason,
        notes: i.notes,
        dataOrigin: i.data_origin,
        allocations: i.allocations ?? [],
        balance: {
          distributed: i.distributed,
          accessionUsed: i.accession_used,
          reserved: i.reserved,
          consumed: i.consumed,
          cancelled: i.cancelled,
          available: i.available,
        },
      })),
      terms: terms.map((t) => ({
        id: t.id,
        kind: t.kind,
        startsOn: t.starts_on,
        endsOn: t.ends_on,
        effectiveOn: t.effective_on,
        justification: t.justification,
        reason: t.reason,
        createdAt: iso(t.created_at)!,
      })),
      history: await registrationHistory(tx, id),
      activationIssues:
        pr.status === 'rascunho' ? await this.activationIssues(tx, id, pr.role) : [],
      permissions: { update, manageItems, manageParties },
    };
  }
}
