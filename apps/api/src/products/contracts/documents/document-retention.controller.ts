import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type DocumentRetentionRow,
  type FiscalYearAccount,
  type Page,
  type RetentionBlocker,
  type RetentionListingDetail,
  type RetentionListingStatus,
  type RetentionListingSummary,
  documentReasonSchema,
  documentRetentionQuerySchema,
  fiscalYearAccountInputSchema,
  fiscalYearAccountUpdateSchema,
  retentionDecisionSchema,
  retentionListingInputSchema,
  retentionListingItemsSchema,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError, isUniqueViolation } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { DOCUMENT_RETENTION, DocumentAccess } from './document-access.service';
import {
  SUMMARY_COLUMNS,
  SUMMARY_JOINS,
  type SummaryRow,
  TODAY,
  toSummary,
} from './document-query';

interface RetentionRow extends SummaryRow {
  final_destination: DocumentRetentionRow['finalDestination'];
  base_date: string;
  eligible_on: string | null;
  blocker: RetentionBlocker | null;
}

interface ListingRow extends Record<string, unknown> {
  id: string;
  number: string;
  description: string;
  status: RetentionListingStatus;
  items: number;
  created_at: string;
  submitted_at: string | null;
  decided_on: string | null;
  decision_reference: string | null;
  decision_notes: string | null;
  cancel_reason: string | null;
}

const toListing = (r: ListingRow): RetentionListingSummary => ({
  id: r.id,
  number: r.number,
  description: r.description,
  status: r.status,
  items: r.items,
  createdAt: new Date(r.created_at).toISOString(),
  submittedAt: r.submitted_at ? new Date(r.submitted_at).toISOString() : null,
  decidedOn: r.decided_on,
  decisionReference: r.decision_reference,
});

/**
 * Temporalidade e destinação (fase 10, entrega 4): elegibilidade calculada por
 * `contracts.document_retention`, prestação de contas julgada por exercício e listagens de
 * eliminação aprovadas fora do sistema. Nenhum arquivo é apagado: a decisão fica registrada e o
 * documento segue guardado com a situação "destinação proposta".
 */
@ApiTags('documentos')
@Controller({ version: '1' })
@RequireModule('contracts.documents')
export class DocumentRetentionController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: DocumentAccess,
  ) {}

  /** Situação de guarda das versões vigentes visíveis. */
  @Get('document-retention')
  @RequirePermission(DOCUMENT_RETENTION)
  retention(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<Page<DocumentRetentionRow>> {
    const q = parseQuery(documentRetentionQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const where = await this.access.visibility(tx, tenant);
      const filters: SQL[] = [where];
      if (q.situation === 'elegivel') filters.push(sql`r.blocker is null`);
      else if (q.situation) filters.push(sql`r.blocker = ${q.situation}`);
      if (q.categoryId) filters.push(sql`i.category_id = ${q.categoryId}`);
      const all = sql.join(filters, sql` and `);
      const { rows } = await tx.execute<RetentionRow>(sql`
        select ${SUMMARY_COLUMNS}, r.final_destination, r.base_date::text as base_date,
          case when r.blocker in ('sem_temporalidade', 'guarda_permanente') then null
            else r.eligible_on::text end as eligible_on, r.blocker
        from contracts.document_retention(${TODAY}) r
        join contracts.document_index i on i.id = r.document_id
        ${SUMMARY_JOINS}
        where ${all}
        order by r.blocker nulls first, r.eligible_on, i.id
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      const { rows: count } = await tx.execute<{ total: number }>(sql`
        select count(*)::int as total
        from contracts.document_retention(${TODAY}) r
        join contracts.document_index i on i.id = r.document_id
        where ${all}`);
      return {
        items: rows.map((r) => ({
          document: toSummary(r),
          finalDestination: r.final_destination,
          baseDate: r.base_date,
          eligibleOn: r.eligible_on,
          blocker: r.blocker,
        })),
        total: count[0]!.total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  // ------------------------------------------------------------ prestação de contas

  @Get('fiscal-year-accounts')
  @RequirePermission(DOCUMENT_RETENTION)
  fiscalYears(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ items: FiscalYearAccount[] }> {
    return this.tenantDb.run(tenant, async (tx) => ({
      items: await this.loadFiscalYears(tx),
    }));
  }

  @Post('fiscal-year-accounts')
  @RequirePermission(DOCUMENT_RETENTION)
  @ZodBody(fiscalYearAccountInputSchema)
  createFiscalYear(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<FiscalYearAccount> {
    const body = parseBody(fiscalYearAccountInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.fiscal_year_accounts (tenant_id, organization_id, year, judged_on,
            reference, notes, created_by, updated_by)
          values (${tenant.tenantId}, ${body.organizationId ?? null}, ${body.year},
            ${body.judgedOn}, ${body.reference}, ${body.notes ?? null}, ${tenant.userId},
            ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) {
            throw new ProblemException(
              'conflict',
              'A prestação de contas deste exercício já está registrada.',
            );
          }
          if (
            (e as { cause?: { constraint?: string } }).cause?.constraint ===
            'fiscal_year_accounts_organization_fk'
          ) {
            fieldError('organizationId', 'entidade não encontrada');
          }
          throw e;
        });
      const id = rows[0]!.id;
      await this.audit.record(tx, tenant, {
        action: 'fiscal_year_account.created',
        entityType: 'fiscal_year_account',
        entityId: id,
        after: body,
      });
      return (await this.loadFiscalYears(tx)).find((f) => f.id === id)!;
    });
  }

  @Patch('fiscal-year-accounts/:id')
  @RequirePermission(DOCUMENT_RETENTION)
  @ZodBody(fiscalYearAccountUpdateSchema)
  updateFiscalYear(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FiscalYearAccount> {
    const body = parseBody(fiscalYearAccountUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = (await this.loadFiscalYears(tx)).find((f) => f.id === id);
      if (!before) throw new ProblemException('notFound', 'Registro não encontrado.');
      await tx.execute(sql`
        update contracts.fiscal_year_accounts set
          judged_on = coalesce(${body.judgedOn ?? null}::date, judged_on),
          reference = coalesce(${body.reference ?? null}, reference),
          notes = case when ${body.notes !== undefined} then ${body.notes ?? null} else notes end,
          updated_by = ${tenant.userId}
        where id = ${id}`);
      const after = (await this.loadFiscalYears(tx)).find((f) => f.id === id)!;
      await this.audit.record(tx, tenant, {
        action: 'fiscal_year_account.updated',
        entityType: 'fiscal_year_account',
        entityId: id,
        before,
        after,
        reason: body.reason,
      });
      return after;
    });
  }

  // ------------------------------------------------------------ listagens de eliminação

  @Get('retention-listings')
  @RequirePermission(DOCUMENT_RETENTION)
  listings(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ items: RetentionListingSummary[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<ListingRow>(sql`
        select l.*, (select count(*)::int from contracts.retention_listing_items it
                     where it.listing_id = l.id) as items
        from contracts.retention_listings l
        order by l.created_at desc, l.id desc`);
      return { items: rows.map(toListing) };
    });
  }

  @Get('retention-listings/:id')
  @RequirePermission(DOCUMENT_RETENTION)
  listing(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RetentionListingDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadListing(tx, id));
  }

  /** Monta a listagem com documentos elegíveis hoje (todos visíveis ao usuário). */
  @Post('retention-listings')
  @RequirePermission(DOCUMENT_RETENTION)
  @ZodBody(retentionListingInputSchema)
  createListing(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<RetentionListingDetail> {
    const body = parseBody(retentionListingInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ id: string; number: string }>(sql`
        insert into contracts.retention_listings (tenant_id, number, description, created_by,
          updated_by)
        values (${tenant.tenantId},
          contracts.next_retention_listing_number(${tenant.tenantId}, ${TODAY}),
          ${body.description}, ${tenant.userId}, ${tenant.userId})
        returning id, number`);
      const listing = rows[0]!;
      await this.addItems(tx, tenant, listing.id, body.documentIds);
      await this.audit.record(tx, tenant, {
        action: 'retention_listing.created',
        entityType: 'retention_listing',
        entityId: listing.id,
        after: {
          number: listing.number,
          description: body.description,
          documentIds: body.documentIds,
        },
      });
      return this.loadListing(tx, listing.id);
    });
  }

  @Post('retention-listings/:id/items')
  @RequirePermission(DOCUMENT_RETENTION)
  @ZodBody(retentionListingItemsSchema)
  addListingItems(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<RetentionListingDetail> {
    const body = parseBody(retentionListingItemsSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.lockListing(tx, id, ['rascunho']);
      await this.addItems(tx, tenant, id, body.documentIds);
      await this.audit.record(tx, tenant, {
        action: 'retention_listing.items_added',
        entityType: 'retention_listing',
        entityId: id,
        after: { documentIds: body.documentIds },
      });
      return this.loadListing(tx, id);
    });
  }

  @Delete('retention-listings/:id/items/:itemId')
  @RequirePermission(DOCUMENT_RETENTION)
  removeListingItem(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ): Promise<RetentionListingDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.lockListing(tx, id, ['rascunho']);
      const { rows } = await tx.execute<{ document_id: string }>(sql`
        delete from contracts.retention_listing_items where id = ${itemId} and listing_id = ${id}
        returning document_id`);
      if (!rows[0]) throw new ProblemException('notFound', 'Item não encontrado.');
      await this.audit.record(tx, tenant, {
        action: 'retention_listing.item_removed',
        entityType: 'retention_listing',
        entityId: id,
        before: { itemId, documentId: rows[0].document_id },
      });
      return this.loadListing(tx, id);
    });
  }

  /**
   * Submete à aprovação (comissão e autoridade, fora do sistema). Confere de novo a elegibilidade e
   * marca os documentos como "destinação proposta".
   */
  @Post('retention-listings/:id/submit')
  @RequirePermission(DOCUMENT_RETENTION)
  submit(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RetentionListingDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.lockListing(tx, id, ['rascunho']);
      const { rows: blocked } = await tx.execute<{ protocol: string; blocker: string }>(sql`
        select i.protocol, r.blocker
        from contracts.retention_listing_items it
        join contracts.document_index i on i.id = it.document_id
        join contracts.document_retention(${TODAY}) r on r.chain_id = it.chain_id
        where it.listing_id = ${id} and r.blocker is not null and r.blocker <> 'em_listagem'`);
      const { rows: n } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from contracts.retention_listing_items where listing_id = ${id}`);
      if (n[0]!.n === 0) {
        throw new ProblemException('invalidState', 'Inclua ao menos um documento na listagem.');
      }
      if (blocked.length) {
        throw new ProblemException(
          'invalidState',
          `Documentos que deixaram de ser elegíveis: ${blocked.map((b) => b.protocol).join(', ')}. Retire-os antes de submeter.`,
          { blocked },
        );
      }
      await tx.execute(sql`
        update contracts.retention_listings
        set status = 'submetida', submitted_at = now(), submitted_by = ${tenant.userId},
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await tx.execute(sql`
        update contracts.document_index i
        set lifecycle_status = 'destinacao_proposta',
          lifecycle_reason = 'Incluído na listagem de eliminação ' || l.number,
          updated_by = ${tenant.userId}
        from contracts.retention_listing_items it
        join contracts.retention_listings l on l.id = it.listing_id
        where it.listing_id = ${id} and i.chain_id = it.chain_id`);
      await this.audit.record(tx, tenant, {
        action: 'retention_listing.submitted',
        entityType: 'retention_listing',
        entityId: id,
        after: { items: n[0]!.n },
      });
      return this.loadListing(tx, id);
    });
  }

  /**
   * Registra a decisão tomada fora do sistema. Aprovada, os documentos seguem guardados com a
   * decisão anotada (a eliminação física não é feita nesta fase); não aprovada, voltam à situação
   * anterior.
   */
  @Post('retention-listings/:id/decision')
  @RequirePermission(DOCUMENT_RETENTION)
  @ZodBody(retentionDecisionSchema)
  decide(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<RetentionListingDetail> {
    const body = parseBody(retentionDecisionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const listing = await this.lockListing(tx, id, ['submetida']);
      await tx.execute(sql`
        update contracts.retention_listings
        set status = ${body.decision}, decided_on = ${body.decidedOn},
          decision_reference = ${body.reference}, decision_notes = ${body.notes ?? null},
          updated_by = ${tenant.userId}
        where id = ${id}`);
      if (body.decision === 'aprovada') {
        await tx.execute(sql`
          update contracts.document_index i
          set lifecycle_reason = ${`Eliminação aprovada em ${body.decidedOn.split('-').reverse().join('/')} (${body.reference}, listagem ${listing.number}). O arquivo continua guardado: a eliminação física não é feita pelo sistema.`},
            updated_by = ${tenant.userId}
          from contracts.retention_listing_items it
          where it.listing_id = ${id} and i.chain_id = it.chain_id`);
      } else {
        await this.restoreLifecycle(tx, tenant, id, `Listagem ${listing.number} não aprovada`);
      }
      await this.audit.record(tx, tenant, {
        action: `retention_listing.${body.decision}`,
        entityType: 'retention_listing',
        entityId: id,
        after: body,
      });
      return this.loadListing(tx, id);
    });
  }

  @Post('retention-listings/:id/cancel')
  @RequirePermission(DOCUMENT_RETENTION)
  @ZodBody(documentReasonSchema)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<RetentionListingDetail> {
    const { reason } = parseBody(documentReasonSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const listing = await this.lockListing(tx, id, ['rascunho', 'submetida']);
      if (listing.status === 'submetida') {
        await this.restoreLifecycle(tx, tenant, id, `Listagem ${listing.number} cancelada`);
      }
      await tx.execute(sql`
        update contracts.retention_listings
        set status = 'cancelada', cancel_reason = ${reason}, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'retention_listing.cancelled',
        entityType: 'retention_listing',
        entityId: id,
        reason,
      });
      return this.loadListing(tx, id);
    });
  }

  // ------------------------------------------------------------ apoio

  private async addItems(
    tx: Transaction,
    tenant: TenantRequestContext,
    listingId: string,
    ids: string[],
  ): Promise<void> {
    const where = await this.access.visibility(tx, tenant);
    const unique = [...new Set(ids)];
    const { rows } = await tx.execute<{
      id: string;
      is_current: boolean;
      blocker: string | null;
      visible: boolean;
    }>(sql`
      select i.id, i.is_current, r.blocker, (${where}) as visible
      from contracts.document_index i
      left join contracts.document_retention(${TODAY}) r on r.document_id = i.id
      where i.id = any(${`{${unique.join(',')}}`}::uuid[])`);
    const found = new Map(rows.map((r) => [r.id, r]));
    const problems: { documentId: string; reason: string }[] = [];
    for (const id of unique) {
      const r = found.get(id);
      if (!r || !r.visible) problems.push({ documentId: id, reason: 'documento não encontrado' });
      else if (!r.is_current) problems.push({ documentId: id, reason: 'versão substituída' });
      else if (r.blocker) problems.push({ documentId: id, reason: r.blocker });
    }
    if (problems.length) {
      throw new ProblemException(
        'invalidState',
        'Só documentos elegíveis hoje entram na listagem.',
        { problems },
      );
    }
    await tx.execute(sql`
      insert into contracts.retention_listing_items (tenant_id, listing_id, document_id, chain_id,
        category_id, base_date, eligible_on, previous_lifecycle, created_by)
      select ${tenant.tenantId}, ${listingId}, r.document_id, r.chain_id, r.category_id,
        r.base_date, r.eligible_on, i.lifecycle_status, ${tenant.userId}
      from contracts.document_retention(${TODAY}) r
      join contracts.document_index i on i.id = r.document_id
      where r.document_id = any(${`{${unique.join(',')}}`}::uuid[])`);
  }

  private async restoreLifecycle(
    tx: Transaction,
    tenant: TenantRequestContext,
    listingId: string,
    reason: string,
  ): Promise<void> {
    await tx.execute(sql`
      update contracts.document_index i
      set lifecycle_status = it.previous_lifecycle, lifecycle_reason = ${reason},
        updated_by = ${tenant.userId}
      from contracts.retention_listing_items it
      where it.listing_id = ${listingId} and i.chain_id = it.chain_id
        and i.lifecycle_status = 'destinacao_proposta'`);
  }

  private async lockListing(
    tx: Transaction,
    id: string,
    allowed: RetentionListingStatus[],
  ): Promise<{ number: string; status: RetentionListingStatus }> {
    const { rows } = await tx.execute<{ number: string; status: RetentionListingStatus }>(sql`
      select number, status from contracts.retention_listings where id = ${id} for update`);
    const l = rows[0];
    if (!l) throw new ProblemException('notFound', 'Listagem não encontrada.');
    if (!allowed.includes(l.status)) {
      throw new ProblemException(
        'invalidState',
        `A listagem está "${l.status}"; esta ação não é possível agora.`,
      );
    }
    return l;
  }

  private async loadListing(tx: Transaction, id: string): Promise<RetentionListingDetail> {
    const { rows } = await tx.execute<ListingRow>(sql`
      select l.*, (select count(*)::int from contracts.retention_listing_items it
                   where it.listing_id = l.id) as items
      from contracts.retention_listings l where l.id = ${id}`);
    const l = rows[0];
    if (!l) throw new ProblemException('notFound', 'Listagem não encontrada.');
    const { rows: items } = await tx.execute<
      SummaryRow & {
        item_id: string;
        item_base: string;
        item_eligible: string;
        blocker_now: RetentionBlocker | null;
      }
    >(sql`
      select ${SUMMARY_COLUMNS}, it.id as item_id, it.base_date::text as item_base,
        it.eligible_on::text as item_eligible,
        case when r.blocker = 'em_listagem' then null else r.blocker end as blocker_now
      from contracts.retention_listing_items it
      join contracts.document_index i on i.id = it.document_id
      left join contracts.document_retention(${TODAY}) r on r.chain_id = it.chain_id
      ${SUMMARY_JOINS}
      where it.listing_id = ${id}
      order by i.protocol`);
    return {
      ...toListing(l),
      decisionNotes: l.decision_notes,
      cancelReason: l.cancel_reason,
      itemsList: items.map((r) => ({
        id: r.item_id,
        document: toSummary(r),
        baseDate: r.item_base,
        eligibleOn: r.item_eligible,
        blockerNow: r.blocker_now,
      })),
    };
  }

  private async loadFiscalYears(tx: Transaction): Promise<FiscalYearAccount[]> {
    const { rows } = await tx.execute<{
      id: string;
      organization_id: string | null;
      organization_name: string | null;
      year: number;
      judged_on: string;
      reference: string;
      notes: string | null;
    }>(sql`
      select f.id, f.organization_id, o.name as organization_name, f.year,
        f.judged_on::text as judged_on, f.reference, f.notes
      from contracts.fiscal_year_accounts f
      left join core.organizations o on o.id = f.organization_id
      order by f.year desc, o.name nulls first`);
    return rows.map((r) => ({
      id: r.id,
      organization: r.organization_id
        ? { id: r.organization_id, name: r.organization_name ?? '' }
        : null,
      year: r.year,
      judgedOn: r.judged_on,
      reference: r.reference,
      notes: r.notes,
    }));
  }
}
