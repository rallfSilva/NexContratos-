import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type ContractPortalWork,
  type ContractorRequestDetail,
  type ContractorRequestSummary,
  REQUEST_STATUS,
  type RequestKind,
  type RequestStatus,
  contractorRequestDecisionSchema,
  contractorRequestInputSchema,
  documentReviewSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError, mapConstraint } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { eventsOf } from '../obligations/obligations.controller';
import { TODAY, contractorDocuments, toContractorDocument } from './contractor-docs';
import { PORTAL_MODULE } from './portal.guard';
import { invoiceSubmissions, toContractInvoice } from './portal-measurements.controller';
import { PortalNotifier } from './portal-notify';

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

export interface RequestRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  contract_number: string;
  number: number;
  kind: RequestKind;
  title: string;
  description: string;
  obligation_id: string | null;
  obligation_number: number | null;
  obligation_title: string | null;
  due_on: string;
  overdue: boolean;
  status: RequestStatus;
  status_reason: string | null;
  response_text: string | null;
  responded_at: Date | null;
  responded_by: string | null;
  created_at: Date;
  created_by_name: string | null;
}

export const REQUEST_SELECT = sql`
  select r.id, r.contract_id, c.number as contract_number, r.number, r.kind, r.title,
    r.description, r.obligation_id, o.number as obligation_number, o.title as obligation_title,
    r.due_on::text as due_on,
    (r.due_on < ${TODAY} and r.status in ('aguardando_envio', 'complementacao')) as overdue,
    r.status, r.status_reason, r.response_text, r.responded_at, pa.full_name as responded_by,
    r.created_at, cu.full_name as created_by_name
  from contracts.contractor_requests r
  join contracts.contracts c on c.tenant_id = r.tenant_id and c.id = r.contract_id
  left join contracts.contract_obligations o on o.tenant_id = r.tenant_id and o.id = r.obligation_id
  left join contracts.portal_accounts pa on pa.tenant_id = r.tenant_id and pa.id = r.responded_by_account
  left join core.users cu on cu.id = r.created_by`;

export const toRequest = (r: RequestRow): ContractorRequestSummary => ({
  id: r.id,
  code: `SOL-${r.number}`,
  kind: r.kind,
  title: r.title,
  description: r.description,
  obligation: r.obligation_id
    ? { id: r.obligation_id, code: `OBR-${r.obligation_number}`, title: r.obligation_title ?? '' }
    : null,
  dueOn: r.due_on,
  overdue: r.overdue,
  status: r.status,
  statusReason: r.status_reason,
  responseText: r.response_text,
  respondedAt: iso(r.responded_at),
  respondedBy: r.responded_by,
  createdAt: iso(r.created_at)!,
  createdBy: r.created_by_name,
});

/** Decisão pedida → situação de destino e de onde ela pode sair. */
const DECISION_FROM: Record<string, RequestStatus[]> = {
  em_analise: ['respondida'],
  atendida: ['respondida', 'em_analise'],
  complementacao: ['respondida', 'em_analise'],
  nao_atendida: ['aguardando_envio', 'respondida', 'em_analise', 'complementacao'],
  cancelada: ['aguardando_envio', 'respondida', 'em_analise', 'complementacao'],
};

const CONSTRAINTS = {
  contractor_requests_same_contract: {
    field: 'obligationId',
    message: 'a obrigação não é deste contrato',
  },
  contractor_requests_transition: { message: 'mudança de situação não permitida' },
};

/**
 * Solicitações à contratada e análise dos documentos que ela envia pelo portal (fase 13,
 * entrega 4). O servidor pede, analisa e decide; a contratada só responde.
 */
@ApiTags('Portal do Contratado (gestão interna)')
@Controller({ version: '1' })
@RequireModule(PORTAL_MODULE)
export class ContractorRequestsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly notifier: PortalNotifier,
  ) {}

  /** Aba do contrato: solicitações, documentos recebidos e obrigações para vincular. */
  @Get('contracts/:id/portal-work')
  @RequirePermission('contracts:portal:read')
  work(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<ContractPortalWork> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, contractId);
      const { rows } = await tx.execute<RequestRow>(sql`
        ${REQUEST_SELECT} where r.contract_id = ${contractId}
        order by r.created_at desc`);
      const docs = await contractorDocuments(
        tx,
        sql`d.contract_id = ${contractId} and d.kind <> 'nota_fiscal'`,
      );
      const { rows: obligations } = await tx.execute<{ id: string; number: number; title: string }>(
        sql`select id, number, title from contracts.contract_obligations
          where contract_id = ${contractId}
            and status not in ('cumprida', 'cumprida_parcialmente', 'nao_cumprida')
          order by number`,
      );
      const perms = await this.access.permissions(tx, tenant);
      const invoices = await invoiceSubmissions(tx, sql`s.contract_id = ${contractId}`);
      return {
        requests: rows.map(toRequest),
        invoiceSubmissions: invoices.map(toContractInvoice),
        documents: docs.map(toContractorDocument),
        obligations: obligations.map((o) => ({
          id: o.id,
          code: `OBR-${o.number}`,
          title: o.title,
        })),
        can: {
          manageRequests: perms.has('contracts:request:manage'),
          review: perms.has('contracts:document:review'),
          linkInvoices: perms.has('contracts:invoice:create'),
        },
      };
    });
  }

  @Post('contracts/:id/contractor-requests')
  @RequirePermission('contracts:request:manage')
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<ContractorRequestDetail> {
    const body = parseBody(contractorRequestInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const contract = await this.access.lockForWrite(
        tx,
        tenant,
        contractId,
        'contracts:request:manage',
      );
      if (['draft', 'cancelled'].includes(contract.status)) {
        throw new ProblemException(
          'invalidState',
          'Contrato em rascunho ou cancelado não recebe solicitações.',
        );
      }
      const { rows: today } = await tx.execute<{ today: string }>(
        sql`select ${TODAY}::text as today`,
      );
      if (body.dueOn < today[0]!.today) fieldError('dueOn', 'o prazo não pode estar no passado');
      let id: string;
      try {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.contractor_requests (tenant_id, contract_id, number, kind, title,
            description, obligation_id, due_on, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId},
            (select coalesce(max(number), 0) + 1 from contracts.contractor_requests
              where contract_id = ${contractId}),
            ${body.kind}, ${body.title}, ${body.description}, ${body.obligationId ?? null},
            ${body.dueOn}, ${tenant.userId}, ${tenant.userId})
          returning id`);
        id = rows[0]!.id;
      } catch (error) {
        mapConstraint(error, CONSTRAINTS);
      }
      await this.event(tx, tenant, contractId, id, null, 'aguardando_envio', null);
      await this.audit.record(tx, tenant, {
        action: 'contractor_request.created',
        entityType: 'contractor_request',
        entityId: id,
        after: { contractId, ...body },
      });
      const detail = await this.detailOf(tx, tenant, id);
      await this.notifier.toContractor(tx, tenant, {
        contractId,
        category: 'solicitacao',
        title: `Nova solicitação ${detail.code} do órgão no contrato ${detail.contractNumber}`,
        href: `/solicitacoes/${id}`,
        key: `solicitacao:${id}`,
      });
      return detail;
    });
  }

  @Get('contractor-requests/:id')
  @RequirePermission('contracts:portal:read')
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ContractorRequestDetail> {
    return this.tenantDb.run(tenant, (tx) => this.detailOf(tx, tenant, id));
  }

  /** Análise: iniciar, atender, pedir complementação (com novo prazo), não atendida, cancelar. */
  @Post('contractor-requests/:id/decision')
  @RequirePermission('contracts:request:manage')
  decide(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ContractorRequestDetail> {
    const body = parseBody(contractorRequestDecisionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const row = await this.lock(tx, tenant, id);
      if (!DECISION_FROM[body.decision]!.includes(row.status)) {
        throw new ProblemException(
          'invalidState',
          `Solicitação "${REQUEST_STATUS[row.status]}" não aceita esta decisão.`,
        );
      }
      if (body.decision === 'complementacao' && body.dueOn) {
        const { rows: today } = await tx.execute<{ today: string }>(
          sql`select ${TODAY}::text as today`,
        );
        if (body.dueOn < today[0]!.today) fieldError('dueOn', 'o prazo não pode estar no passado');
      }
      const reason =
        body.decision === 'em_analise' || body.decision === 'atendida'
          ? (body.reason ?? null)
          : body.reason!;
      try {
        await tx.execute(sql`
          update contracts.contractor_requests
          set status = ${body.decision}, status_reason = ${reason},
            due_on = ${body.decision === 'complementacao' && body.dueOn ? body.dueOn : sql`due_on`},
            updated_by = ${tenant.userId}
          where id = ${id}`);
      } catch (error) {
        mapConstraint(error, CONSTRAINTS);
      }
      const eventId = await this.event(
        tx,
        tenant,
        row.contract_id,
        id,
        row.status,
        body.decision,
        reason,
      );
      if (body.decision === 'complementacao') {
        await this.notifier.toContractor(tx, tenant, {
          contractId: row.contract_id,
          category: 'solicitacao',
          title: `O órgão pediu complementação da solicitação SOL-${row.number} no contrato ${row.contract_number}`,
          href: `/solicitacoes/${id}`,
          key: `solicitacao:${id}:${eventId}`,
        });
      }
      await this.audit.record(tx, tenant, {
        action: 'contractor_request.decided',
        entityType: 'contractor_request',
        entityId: id,
        before: { status: row.status },
        after: { status: body.decision, dueOn: body.dueOn ?? null },
        reason: reason ?? undefined,
      });
      return this.detailOf(tx, tenant, id);
    });
  }

  /**
   * Análise de documento enviado pela contratada: aprovar, rejeitar ou pedir complementação
   * (motivo obrigatório nas duas últimas). Vale para a versão analisada; nova versão volta a
   * "pendente".
   */
  @Post('portal-documents/:id/review')
  @RequirePermission('contracts:document:review')
  review(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<{ id: string; reviewStatus: string }> {
    const body = parseBody(documentReviewSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        contract_id: string;
        contract_number: string;
        title: string;
        status: string;
        review_status: string;
      }>(sql`
        select d.contract_id, c.number as contract_number, d.title, d.status,
          coalesce(di.review_status, 'pendente') as review_status
        from contracts.contract_documents d
        join contracts.contracts c on c.id = d.contract_id
        left join contracts.document_index di on di.contract_document_id = d.id
        where d.id = ${id} and d.portal_account_id is not null and d.deleted_at is null
          and d.kind <> 'nota_fiscal'`);
      const doc = rows[0];
      if (!doc) throw new ProblemException('notFound', 'Documento não encontrado.');
      await this.access.lockForWrite(tx, tenant, doc.contract_id, 'contracts:document:review');
      if (doc.status !== 'current' || !['pendente', 'em_analise'].includes(doc.review_status)) {
        throw new ProblemException('invalidState', 'Este documento não aguarda análise.');
      }
      try {
        await tx.execute(sql`
          insert into contracts.portal_document_reviews
            (tenant_id, contract_id, document_id, decision, reason, reviewed_by)
          values (${tenant.tenantId}, ${doc.contract_id}, ${id}, ${body.decision},
            ${body.reason ?? null}, ${tenant.userId})`);
      } catch (error) {
        mapConstraint(error, {
          portal_document_reviews_document_key: {
            message: 'outra pessoa acabou de analisar este documento',
            conflict: true,
          },
        });
      }
      await tx.execute(sql`
        update contracts.document_index
        set review_status = ${body.decision},
          reviewer_membership_id = ${tenant.membershipId}, updated_by = ${tenant.userId}
        where contract_document_id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'portal_document.reviewed',
        entityType: 'contract_document',
        entityId: id,
        before: { reviewStatus: doc.review_status },
        after: { reviewStatus: body.decision, contractId: doc.contract_id },
        reason: body.reason ?? undefined,
      });
      const verdict = {
        aprovado: 'foi aprovado',
        rejeitado: 'foi rejeitado',
        complementacao: 'precisa de complementação',
      }[body.decision];
      await this.notifier.toContractor(tx, tenant, {
        contractId: doc.contract_id,
        category: 'documento',
        title: `O documento "${doc.title.slice(0, 80)}" ${verdict} (contrato ${doc.contract_number})`,
        href: `/contratos/${doc.contract_id}#documentos-enviados`,
        key: `documento:${id}:analise`,
      });
      return { id, reviewStatus: body.decision };
    });
  }

  // -------------------------------------------------------------------------------------------

  private async event(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    requestId: string,
    from: string | null,
    to: string,
    reason: string | null,
  ): Promise<string> {
    const { rows } = await tx.execute<{ id: string }>(sql`
      insert into contracts.contractor_request_events
        (tenant_id, contract_id, request_id, from_status, to_status, reason, actor_type, user_id)
      values (${tenant.tenantId}, ${contractId}, ${requestId}, ${from}, ${to}, ${reason},
        'user', ${tenant.userId})
      returning id`);
    return rows[0]!.id;
  }

  private async lock(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<RequestRow> {
    const { rows: base } = await tx.execute<{ contract_id: string }>(sql`
      select contract_id from contracts.contractor_requests where id = ${id}`);
    if (!base[0]) throw new ProblemException('notFound', 'Solicitação não encontrada.');
    await this.access.lockForWrite(tx, tenant, base[0].contract_id, 'contracts:request:manage');
    await tx.execute(sql`select 1 from contracts.contractor_requests where id = ${id} for update`);
    const { rows } = await tx.execute<RequestRow>(sql`${REQUEST_SELECT} where r.id = ${id}`);
    return rows[0]!;
  }

  private async detailOf(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<ContractorRequestDetail> {
    const { rows } = await tx.execute<RequestRow>(sql`${REQUEST_SELECT} where r.id = ${id}`);
    const row = rows[0];
    if (!row) throw new ProblemException('notFound', 'Solicitação não encontrada.');
    await this.access.findVisible(tx, tenant, row.contract_id);
    const perms = await this.access.permissions(tx, tenant);
    const docs = await contractorDocuments(tx, sql`d.request_id = ${id}`);
    return {
      ...toRequest(row),
      contractId: row.contract_id,
      contractNumber: row.contract_number,
      events: await eventsOf(tx, 'contractor_request_events', 'request_id', id),
      documents: docs.map(toContractorDocument),
      can: {
        decide: perms.has('contracts:request:manage'),
        review: perms.has('contracts:document:review'),
      },
    };
  }
}
