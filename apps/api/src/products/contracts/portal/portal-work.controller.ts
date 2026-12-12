/// <reference types="multer" />
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  PORTAL_ATTACHMENT_MAX_FILES,
  PORTAL_DOCUMENT_MAX_BYTES,
  type PortalObligation,
  type PortalObligationDetail,
  type PortalPending,
  type PortalProfile,
  type PortalRequest,
  type PortalRequestDetail,
  type PortalSentDocument,
  REQUEST_OPEN,
  portalDocumentSchema,
  portalObligationProofSchema,
  portalRequestResponseSchema,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Portal } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { RateLimit } from '../../../core/rate-limit/rate-limit.guard';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import {
  OBLIGATION_SELECT,
  type ObligationRow,
  toObligation,
} from '../obligations/obligations.controller';
import { contractorDocuments, storeContractorDocuments, toPortalDocument } from './contractor-docs';
import { REQUEST_SELECT, type RequestRow } from './contractor-requests.controller';
import { PortalAccess } from './portal-access.service';
import { PortalNotifier } from './portal-notify';
import { streamFile } from './portal-attachments';

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** Situações em que a contratada ainda pode enviar comprovação. */
const PROOF_OPEN = ['pendente', 'em_andamento', 'aguardando_comprovacao', 'em_esclarecimento'];

const listQuery = z.object({ contractId: z.uuid().optional() });
const multipart = z.object({ dados: z.string().min(2, 'envie os dados') });

function parseJson(raw: unknown): unknown {
  const { dados } = parseBody(multipart, raw);
  try {
    return JSON.parse(dados);
  } catch {
    fieldError('dados', 'dados em formato inválido');
  }
}

/** Contratos que a conta enxerga agora (concessão ativa e função única de acesso). */
const GRANTED = (accountId: string, alias: string) => sql`
  exists (select 1 from contracts.portal_contract_grants g
    where g.account_id = ${accountId} and g.contract_id = ${sql.raw(alias)}.contract_id
      and g.revoked_at is null)
  and contracts.portal_can_access(${accountId}, ${sql.raw(alias)}.contract_id)`;

const toPortalRequest = (r: RequestRow): PortalRequest => ({
  id: r.id,
  code: `SOL-${r.number}`,
  contractId: r.contract_id,
  contractNumber: r.contract_number,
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
  pending: REQUEST_OPEN.includes(r.status),
});

const toPortalObligation = (r: ObligationRow): PortalObligation => {
  const o = toObligation(r);
  return {
    id: o.id,
    code: o.code,
    contractId: r.contract_id,
    contractNumber: r.contract_number,
    title: o.title,
    description: o.description,
    criterion: o.criterion,
    periodicity: o.periodicity,
    dueOn: o.dueOn,
    overdue: o.overdue,
    evidenceRequired: o.evidenceRequired,
    status: o.status,
    statusReason: o.statusReason,
    pending: PROOF_OPEN.includes(o.status),
  };
};

const uploads = () =>
  UseInterceptors(
    FilesInterceptor('arquivos', PORTAL_ATTACHMENT_MAX_FILES, {
      limits: { fileSize: PORTAL_DOCUMENT_MAX_BYTES + 1, files: PORTAL_ATTACHMENT_MAX_FILES },
    }),
  );

/**
 * Pendências da contratada no portal (fase 13, entrega 4): solicitações do órgão, obrigações do
 * contrato e documentos enviados. Enviar não é aprovar: a análise e a decisão são do órgão.
 */
@ApiTags('Portal do Contratado')
@Controller({ path: 'portal', version: '1' })
@RateLimit('portal')
export class PortalWorkController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PortalAccess,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly notifier: PortalNotifier,
  ) {}

  /** O que espera a contratada em todos os contratos concedidos. */
  @Get('pending')
  @Portal()
  pending(@CurrentTenant() tenant: TenantRequestContext): Promise<PortalPending> {
    const accountId = this.account(tenant);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: requests } = await tx.execute<RequestRow>(sql`
        ${REQUEST_SELECT}
        where ${GRANTED(accountId, 'r')} and r.status in ('aguardando_envio', 'complementacao')
        order by r.due_on, r.number`);
      const { rows: obligations } = await tx.execute<ObligationRow>(sql`
        ${OBLIGATION_SELECT}
        where ${GRANTED(accountId, 'o')}
          and o.status in ('pendente', 'em_andamento', 'aguardando_comprovacao', 'em_esclarecimento')
        order by o.due_on, o.number`);
      const docs = await contractorDocuments(
        tx,
        sql`${GRANTED(accountId, 'd')} and d.status = 'current'
          and di.review_status in ('rejeitado', 'complementacao')`,
      );
      const profiles = await this.profiles(tx, accountId);
      return {
        requests: requests.map(toPortalRequest),
        obligations: obligations.map(toPortalObligation),
        returned: docs.map((d) => toPortalDocument(d, profiles.get(d.contract_id) === 'atuacao')),
      };
    });
  }

  // --- Solicitações ----------------------------------------------------------------------

  @Get('requests')
  @Portal()
  requests(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: PortalRequest[] }> {
    const q = parseQuery(listQuery, raw);
    const accountId = this.account(tenant);
    return this.tenantDb.run(tenant, async (tx) => {
      const filter: SQL = q.contractId ? sql` and r.contract_id = ${q.contractId}` : sql``;
      const { rows } = await tx.execute<RequestRow>(sql`
        ${REQUEST_SELECT} where ${GRANTED(accountId, 'r')} ${filter}
        order by (r.status in ('aguardando_envio', 'complementacao')) desc, r.due_on desc
        limit 300`);
      return { items: rows.map(toPortalRequest) };
    });
  }

  @Get('requests/:id')
  @Portal()
  request(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalRequestDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { row, profile } = await this.loadRequest(tx, req, id);
      return this.requestDetail(tx, row, profile);
    });
  }

  /** Resposta à solicitação: texto e/ou arquivos (multipart: `dados` e `arquivos`). */
  @Post('requests/:id/response')
  @Portal()
  @RateLimit('portal-upload')
  @ApiConsumes('multipart/form-data')
  @uploads()
  respond(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<PortalRequestDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { row, profile } = await this.loadRequest(tx, req, id, true);
      const body = parseBody(portalRequestResponseSchema, parseJson(raw));
      this.requireAction(profile);
      if (!REQUEST_OPEN.includes(row.status)) {
        throw new ProblemException('invalidState', 'Esta solicitação não aguarda envio.');
      }
      const text = body.responseText?.trim() || null;
      const list = files ?? [];
      if (row.kind === 'esclarecimento') {
        if (!list.length && (text?.length ?? 0) < 10) {
          fieldError('responseText', 'escreva o esclarecimento (mínimo de 10 caracteres) ou anexe');
        }
      } else if (!list.length) {
        fieldError('arquivos', 'anexe o documento pedido');
      }
      const accountId = this.account(tenant);
      const ids = await storeContractorDocuments(tx, tenant, this.files, list, {
        contractId: row.contract_id,
        accountId,
        kind:
          row.kind === 'comprovacao_obrigacao' ? 'comprovacao_obrigacao' : 'resposta_solicitacao',
        title: (name) => `SOL-${row.number}: ${row.title} (${name})`,
        requestId: id,
        obligationId: row.obligation_id,
      });
      await tx.execute(sql`
        update contracts.contractor_requests
        set status = 'respondida', response_text = ${text}, responded_at = now(),
          responded_by_account = ${accountId}, updated_by = ${accountId}
        where id = ${id}`);
      await this.requestEvent(tx, tenant, row, accountId, text);
      if (row.kind === 'comprovacao_obrigacao' && row.obligation_id && ids.length) {
        await this.obligationToReview(
          tx,
          tenant,
          row.contract_id,
          row.obligation_id,
          accountId,
          null,
        );
      }
      await this.audit.record(tx, tenant, {
        action: 'portal_request.answered',
        entityType: 'contractor_request',
        entityId: id,
        after: { contractId: row.contract_id, documents: ids },
      });
      await this.notifier.toTeam(
        tx,
        tenant,
        row.contract_id,
        `A contratada respondeu à solicitação SOL-${row.number} do contrato ${row.contract_number}`,
        `/contratos/${row.contract_id}?aba=portal`,
      );
      const fresh = await this.loadRequest(tx, req, id);
      return this.requestDetail(tx, fresh.row, profile);
    });
  }

  // --- Obrigações ------------------------------------------------------------------------

  @Get('obligations')
  @Portal()
  obligations(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: PortalObligation[] }> {
    const q = parseQuery(listQuery, raw);
    const accountId = this.account(tenant);
    return this.tenantDb.run(tenant, async (tx) => {
      const filter: SQL = q.contractId ? sql` and o.contract_id = ${q.contractId}` : sql``;
      const { rows } = await tx.execute<ObligationRow>(sql`
        ${OBLIGATION_SELECT} where ${GRANTED(accountId, 'o')} ${filter}
        order by o.due_on, o.number limit 300`);
      return { items: rows.map(toPortalObligation) };
    });
  }

  @Get('obligations/:id')
  @Portal()
  obligation(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalObligationDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { row, profile } = await this.loadObligation(tx, req, id);
      return this.obligationDetail(tx, row, profile);
    });
  }

  /** Comprovação: arquivos e observação. Leva a obrigação a "em análise", nunca a "cumprida". */
  @Post('obligations/:id/proof')
  @Portal()
  @RateLimit('portal-upload')
  @ApiConsumes('multipart/form-data')
  @uploads()
  proof(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<PortalObligationDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { row, profile } = await this.loadObligation(tx, req, id, true);
      const body = parseBody(portalObligationProofSchema, parseJson(raw));
      this.requireAction(profile);
      if (!PROOF_OPEN.includes(row.status)) {
        throw new ProblemException('invalidState', 'Esta obrigação não aguarda comprovação agora.');
      }
      if (!files?.length) fieldError('arquivos', 'anexe a comprovação');
      const accountId = this.account(tenant);
      const note = body.note?.trim() || null;
      const ids = await storeContractorDocuments(tx, tenant, this.files, files, {
        contractId: row.contract_id,
        accountId,
        kind: 'comprovacao_obrigacao',
        title: (name) => `OBR-${row.number}: ${row.title} (${name})`,
        description: note,
        obligationId: id,
      });
      await this.obligationToReview(tx, tenant, row.contract_id, id, accountId, note);
      await this.audit.record(tx, tenant, {
        action: 'portal_obligation.proof_sent',
        entityType: 'contract_obligation',
        entityId: id,
        after: { contractId: row.contract_id, documents: ids },
      });
      await this.notifier.toTeam(
        tx,
        tenant,
        row.contract_id,
        `A contratada enviou comprovação da obrigação OBR-${row.number} do contrato ${row.contract_number}`,
        `/contratos/${row.contract_id}?aba=obrigacoes`,
      );
      const fresh = await this.loadObligation(tx, req, id);
      return this.obligationDetail(tx, fresh.row, profile);
    });
  }

  // --- Documentos enviados ---------------------------------------------------------------

  @Get('contracts/:id/sent-documents')
  @Portal()
  sentDocuments(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<{ items: PortalSentDocument[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { profile } = await this.access.contractOr404(tx, req, contractId);
      const docs = await contractorDocuments(
        tx,
        sql`d.contract_id = ${contractId} and d.kind <> 'nota_fiscal'`,
      );
      return { items: docs.map((d) => toPortalDocument(d, profile === 'atuacao')) };
    });
  }

  /**
   * Documento enviado por iniciativa da contratada, ou nova versão de um documento devolvido
   * (`replacesId`). Um arquivo por envio; a análise começa "pendente".
   */
  @Post('contracts/:id/sent-documents')
  @Portal()
  @RateLimit('portal-upload')
  @ApiConsumes('multipart/form-data')
  @uploads()
  sendDocument(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<PortalSentDocument> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { profile } = await this.access.contractOr404(tx, req, contractId);
      const body = parseBody(portalDocumentSchema, parseJson(raw));
      this.requireAction(profile);
      if (files?.length !== 1) fieldError('arquivos', 'anexe um arquivo');
      const accountId = this.account(tenant);
      interface Replaced extends Record<string, unknown> {
        id: string;
        version: number;
        kind: string;
        request_id: string | null;
        obligation_id: string | null;
        review_status: string;
      }
      let replaces: Replaced | null = null;
      if (body.replacesId) {
        const { rows } = await tx.execute<Replaced>(sql`
          select d.id, d.version, d.kind, d.request_id, d.obligation_id,
            coalesce(di.review_status, 'pendente') as review_status
          from contracts.contract_documents d
          left join contracts.document_index di on di.contract_document_id = d.id
          where d.id = ${body.replacesId} and d.contract_id = ${contractId}
            and d.portal_account_id is not null and d.status = 'current' and d.deleted_at is null
            and d.kind <> 'nota_fiscal'
          for update of d`);
        const prev = rows[0];
        if (!prev || !['rejeitado', 'complementacao'].includes(prev.review_status)) {
          fieldError('replacesId', 'só documento devolvido pelo órgão recebe nova versão');
        }
        replaces = prev;
      }
      const [id] = await storeContractorDocuments(tx, tenant, this.files, files, {
        contractId,
        accountId,
        kind: (replaces?.kind as 'documento_contratada' | undefined) ?? 'documento_contratada',
        title: () => body.title,
        description: body.description ?? null,
        requestId: replaces?.request_id ?? null,
        obligationId: replaces?.obligation_id ?? null,
        replaces,
      });
      // Nova versão de documento de uma solicitação em complementação conta como resposta.
      if (replaces?.request_id) {
        const { rows } = await tx.execute<RequestRow>(sql`
          ${REQUEST_SELECT} where r.id = ${replaces.request_id} and r.status = 'complementacao'`);
        if (rows[0]) {
          await tx.execute(sql`
            update contracts.contractor_requests
            set status = 'respondida', responded_at = now(), responded_by_account = ${accountId},
              updated_by = ${accountId}
            where id = ${rows[0].id}`);
          await this.requestEvent(tx, tenant, rows[0], accountId, 'Nova versão do documento');
        }
      }
      await this.audit.record(tx, tenant, {
        action: replaces ? 'portal_document.replaced' : 'portal_document.sent',
        entityType: 'contract_document',
        entityId: id!,
        before: replaces ? { documentId: replaces.id, version: replaces.version } : undefined,
        after: { contractId, title: body.title },
      });
      const { rows: c } = await tx.execute<{ number: string }>(sql`
        select number from contracts.contracts where id = ${contractId}`);
      await this.notifier.toTeam(
        tx,
        tenant,
        contractId,
        `${replaces ? 'Nova versão de documento' : 'Documento enviado'} pela contratada no contrato ${c[0]?.number ?? ''}: ${body.title}`,
        `/contratos/${contractId}?aba=portal`,
      );
      const docs = await contractorDocuments(tx, sql`d.id = ${id!}`);
      return toPortalDocument(docs[0]!, true);
    });
  }

  @Get('sent-documents/:id/file')
  @Portal()
  async sentFile(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ contract_id: string; file_id: string }>(sql`
        select contract_id, file_id from contracts.contract_documents
        where id = ${id} and portal_account_id is not null and deleted_at is null`);
      if (!rows[0]) throw new ProblemException('notFound', 'Documento não encontrado.');
      await this.access.contractOr404(tx, req, rows[0].contract_id);
      return this.files.open(tx, rows[0].file_id);
    });
    return streamFile(res, file);
  }

  // -------------------------------------------------------------------------------------------

  private account(tenant: TenantRequestContext): string {
    const id = tenant.external?.accountId;
    if (!id) throw new ProblemException('forbidden');
    return id;
  }

  private requireAction(profile: PortalProfile): void {
    if (profile !== 'atuacao') {
      throw new ProblemException(
        'forbidden',
        'Seu perfil neste contrato é só de consulta: você vê, mas não envia nem responde.',
      );
    }
  }

  private async profiles(tx: Transaction, accountId: string): Promise<Map<string, PortalProfile>> {
    const { rows } = await tx.execute<{ contract_id: string; profile: PortalProfile }>(sql`
      select contract_id, profile from contracts.portal_contract_grants
      where account_id = ${accountId} and revoked_at is null`);
    return new Map(rows.map((r) => [r.contract_id, r.profile]));
  }

  private async loadRequest(
    tx: Transaction,
    req: Request,
    id: string,
    lock = false,
  ): Promise<{ row: RequestRow; profile: PortalProfile }> {
    const { rows: base } = await tx.execute<{ contract_id: string }>(sql`
      select contract_id from contracts.contractor_requests where id = ${id}`);
    if (!base[0]) throw new ProblemException('notFound', 'Solicitação não encontrada.');
    const { profile } = await this.access.contractOr404(tx, req, base[0].contract_id);
    if (lock) {
      await tx.execute(
        sql`select 1 from contracts.contractor_requests where id = ${id} for update`,
      );
    }
    const { rows } = await tx.execute<RequestRow>(sql`${REQUEST_SELECT} where r.id = ${id}`);
    return { row: rows[0]!, profile };
  }

  private async loadObligation(
    tx: Transaction,
    req: Request,
    id: string,
    lock = false,
  ): Promise<{ row: ObligationRow; profile: PortalProfile }> {
    const { rows: base } = await tx.execute<{ contract_id: string }>(sql`
      select contract_id from contracts.contract_obligations where id = ${id}`);
    if (!base[0]) throw new ProblemException('notFound', 'Obrigação não encontrada.');
    const { profile } = await this.access.contractOr404(tx, req, base[0].contract_id);
    if (lock) {
      await tx.execute(
        sql`select 1 from contracts.contract_obligations where id = ${id} for update`,
      );
    }
    const { rows } = await tx.execute<ObligationRow>(sql`${OBLIGATION_SELECT} where o.id = ${id}`);
    return { row: rows[0]!, profile };
  }

  private async requestDetail(
    tx: Transaction,
    row: RequestRow,
    profile: PortalProfile,
  ): Promise<PortalRequestDetail> {
    const docs = await contractorDocuments(tx, sql`d.request_id = ${row.id}`);
    const canAct = profile === 'atuacao';
    return {
      ...toPortalRequest(row),
      documents: docs.map((d) => toPortalDocument(d, canAct)),
      can: { respond: canAct && REQUEST_OPEN.includes(row.status) },
    };
  }

  private async obligationDetail(
    tx: Transaction,
    row: ObligationRow,
    profile: PortalProfile,
  ): Promise<PortalObligationDetail> {
    const docs = await contractorDocuments(tx, sql`d.obligation_id = ${row.id}`);
    const canAct = profile === 'atuacao';
    return {
      ...toPortalObligation(row),
      documents: docs.map((d) => toPortalDocument(d, canAct)),
      can: { submit: canAct && PROOF_OPEN.includes(row.status) },
    };
  }

  private async requestEvent(
    tx: Transaction,
    tenant: TenantRequestContext,
    row: RequestRow,
    accountId: string,
    text: string | null,
  ): Promise<void> {
    await tx.execute(sql`
      insert into contracts.contractor_request_events
        (tenant_id, contract_id, request_id, from_status, to_status, reason, actor_type, account_id)
      values (${tenant.tenantId}, ${row.contract_id}, ${row.id}, ${row.status}, 'respondida',
        ${text}, 'external', ${accountId})`);
  }

  /** A comprovação leva a obrigação a "em análise" (o máximo que a contratada alcança). */
  private async obligationToReview(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    obligationId: string,
    accountId: string,
    note: string | null,
  ): Promise<void> {
    const { rows } = await tx.execute<{ status: string }>(sql`
      select status from contracts.contract_obligations where id = ${obligationId} for update`);
    const from = rows[0]?.status;
    if (!from || !PROOF_OPEN.includes(from)) return;
    await tx.execute(sql`
      update contracts.contract_obligations set status = 'em_analise', status_reason = null,
        updated_by = ${accountId}
      where id = ${obligationId}`);
    await tx.execute(sql`
      insert into contracts.contract_obligation_events
        (tenant_id, contract_id, obligation_id, from_status, to_status, reason, actor_type, account_id)
      values (${tenant.tenantId}, ${contractId}, ${obligationId}, ${from}, 'em_analise', ${note},
        'external', ${accountId})`);
  }
}
