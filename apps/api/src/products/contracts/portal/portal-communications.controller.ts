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
  PORTAL_ATTACHMENT_MAX_BYTES,
  PORTAL_ATTACHMENT_MAX_FILES,
  type PortalCommunication,
  type PortalCommunicationDetail,
  type PortalProfile,
  portalManifestationSchema,
  portalResponseSchema,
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
import { PortalAccess } from './portal-access.service';
import { portalAttachments, storePortalAttachments, streamFile } from './portal-attachments';

interface Row extends Record<string, unknown> {
  id: string;
  number: number;
  year: number;
  contract_id: string;
  contract_number: string;
  origin: 'orgao' | 'contratada';
  kind: string;
  subject: string;
  status: string;
  occurrence_id: string | null;
  occurrence_code: string | null;
  sent_at: Date | null;
  received_at: Date | null;
  response_due_on: string | null;
  response_days: number | null;
  overdue: boolean;
  acknowledged_at: Date | null;
  pending: boolean;
}

interface DetailRow extends Row {
  body: string;
  recipient_name: string;
  acknowledged_by: string | null;
  response_text: string | null;
  response_received_at: Date | null;
  response_by: string | null;
  author: string | null;
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** Só o que a contratada pode ver: enviado pelo portal ou escrito por ela. */
const VISIBLE = sql`(
  (m.origin = 'orgao' and m.send_channel = 'portal'
    and m.status in ('enviada', 'recebida', 'respondida', 'prazo_esgotado'))
  or m.origin = 'contratada')`;

const OPEN = ['enviada', 'recebida', 'prazo_esgotado'];

const SELECT = (accountId: string) => sql`
  select m.id, m.number, m.year, m.contract_id, c.number as contract_number, m.origin, m.kind,
    m.subject, m.status, m.response_days,
    -- A ocorrência só aparece se também foi disponibilizada.
    case when ps.id is not null then m.occurrence_id end as occurrence_id,
    case when ps.id is not null then o.number || '/' || o.year end as occurrence_code,
    coalesce(m.sent_at, m.received_at) as sent_at, m.received_at,
    m.response_due_on::text as response_due_on, m.acknowledged_at,
    (m.status in ('enviada', 'recebida', 'prazo_esgotado') and m.response_due_on is not null
      and m.response_due_on < (now() at time zone 'America/Sao_Paulo')::date) as overdue,
    (m.origin = 'orgao' and m.status in ('enviada', 'recebida', 'prazo_esgotado')
      and (m.acknowledged_at is null or m.response_days is not null)) as pending
  from contracts.occurrence_communications m
  join contracts.contracts c on c.tenant_id = m.tenant_id and c.id = m.contract_id
  join contracts.portal_contract_grants g on g.tenant_id = m.tenant_id
    and g.contract_id = m.contract_id and g.account_id = ${accountId} and g.revoked_at is null
  left join contracts.contract_occurrences o
    on o.tenant_id = m.tenant_id and o.id = m.occurrence_id
  left join contracts.portal_shares ps on ps.tenant_id = m.tenant_id
    and ps.resource_type = 'occurrence' and ps.resource_id = m.occurrence_id
    and ps.revoked_at is null
  where ${VISIBLE} and contracts.portal_can_access(${accountId}, m.contract_id)`;

const toItem = (r: Row): PortalCommunication => ({
  id: r.id,
  code: `${r.number}/${r.year}`,
  contractId: r.contract_id,
  contractNumber: r.contract_number,
  origin: r.origin,
  kind: r.kind,
  subject: r.subject,
  status: r.status,
  occurrence:
    r.occurrence_id && r.occurrence_code ? { id: r.occurrence_id, code: r.occurrence_code } : null,
  sentAt: iso(r.sent_at),
  responseDueOn: r.response_due_on,
  overdue: r.overdue,
  acknowledgedAt: iso(r.acknowledged_at),
  pending: r.pending,
});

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

const NOT_FOUND = () => new ProblemException('notFound', 'Comunicação não encontrada.');

/**
 * Comunicações pelo Portal do Contratado (fase 13, entrega 3). A contratada vê o que o órgão enviou
 * pelo portal, dá ciência, responde com anexos e se manifesta por conta própria. Nada disso aprova
 * nem altera ato do órgão: a análise segue pelos fluxos da fiscalização.
 */
@ApiTags('Portal do Contratado')
@Controller({ path: 'portal', version: '1' })
@RateLimit('portal')
export class PortalCommunicationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PortalAccess,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  @Get('communications')
  @Portal()
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: PortalCommunication[] }> {
    const q = parseQuery(listQuery, raw);
    const accountId = this.account(tenant);
    return this.tenantDb.run(tenant, async (tx) => {
      const filter: SQL = q.contractId ? sql` and m.contract_id = ${q.contractId}` : sql``;
      const { rows } = await tx.execute<Row>(sql`
        ${SELECT(accountId)} ${filter}
        order by coalesce(m.sent_at, m.received_at) desc nulls last, m.year desc, m.number desc
        limit 300`);
      return { items: rows.map(toItem) };
    });
  }

  @Get('communications/:id')
  @Portal()
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalCommunicationDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { row, profile } = await this.load(tx, tenant, req, id);
      return this.toDetail(tx, row, profile);
    });
  }

  /** "Dar ciência": a contratada confirma que leu. Não substitui notificação formal. */
  @Post('communications/:id/acknowledge')
  @Portal()
  acknowledge(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalCommunicationDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { row, profile } = await this.load(tx, tenant, req, id, true);
      this.requireAction(profile);
      if (row.origin !== 'orgao' || !OPEN.includes(row.status) || row.acknowledged_at) {
        throw new ProblemException('invalidState', 'Esta comunicação não aguarda ciência.');
      }
      const accountId = this.account(tenant);
      await tx.execute(sql`
        update contracts.occurrence_communications
        set acknowledged_at = now(), acknowledged_by_account = ${accountId},
          status = case when status = 'enviada' then 'recebida' else status end,
          received_at = coalesce(received_at, now()), updated_by = ${accountId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'portal_communication.acknowledged',
        entityType: 'occurrence_communication',
        entityId: id,
        after: { contractId: row.contract_id },
      });
      return this.toDetail(tx, (await this.load(tx, tenant, req, id)).row, profile);
    });
  }

  /** Resposta da contratada, com anexos (multipart: `dados` em JSON e `arquivos`). */
  @Post('communications/:id/response')
  @Portal()
  @RateLimit('portal-upload')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('arquivos', PORTAL_ATTACHMENT_MAX_FILES, {
      limits: { fileSize: PORTAL_ATTACHMENT_MAX_BYTES + 1, files: PORTAL_ATTACHMENT_MAX_FILES },
    }),
  )
  respond(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @UploadedFiles() uploads: Express.Multer.File[] | undefined,
  ): Promise<PortalCommunicationDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { row, profile } = await this.load(tx, tenant, req, id, true);
      const body = parseBody(portalResponseSchema, parseJson(raw));
      this.requireAction(profile);
      if (row.origin !== 'orgao' || !OPEN.includes(row.status)) {
        throw new ProblemException('invalidState', 'Esta comunicação não aguarda resposta.');
      }
      const accountId = this.account(tenant);
      await tx.execute(sql`
        update contracts.occurrence_communications
        set status = 'respondida', received_at = coalesce(received_at, now()),
          response_text = ${body.responseText}, response_received_at = now(),
          response_registered_by = ${accountId}, response_by_account = ${accountId},
          acknowledged_at = coalesce(acknowledged_at, now()),
          acknowledged_by_account = coalesce(acknowledged_by_account, ${accountId}),
          updated_by = ${accountId}
        where id = ${id}`);
      const attached = await storePortalAttachments(tx, tenant, this.files, uploads ?? [], {
        contractId: row.contract_id,
        communicationId: id,
        accountId,
      });
      const { rows: occ } = await tx.execute<{ occurrence_id: string | null }>(sql`
        select occurrence_id from contracts.occurrence_communications where id = ${id}`);
      if (occ[0]?.occurrence_id) {
        await tx.execute(sql`
          update contracts.contract_occurrences set status = 'em_analise', updated_by = ${accountId}
          where id = ${occ[0].occurrence_id} and status = 'aguardando_manifestacao'`);
      }
      await this.audit.record(tx, tenant, {
        action: 'portal_communication.answered',
        entityType: 'occurrence_communication',
        entityId: id,
        after: { contractId: row.contract_id, attachments: attached },
      });
      await this.notifyTeam(
        tx,
        tenant,
        row.contract_id,
        `A contratada respondeu à comunicação ${row.number}/${row.year} do contrato ${row.contract_number}`,
        `/fiscalizacao/comunicacoes/${id}`,
      );
      return this.toDetail(tx, (await this.load(tx, tenant, req, id)).row, profile);
    });
  }

  /**
   * Manifestação espontânea da contratada no contrato, opcionalmente sobre uma ocorrência
   * disponibilizada. Entra registrada, sem aprovação, e avisa gestor e fiscais.
   */
  @Post('contracts/:id/manifestations')
  @Portal()
  @RateLimit('portal-upload')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('arquivos', PORTAL_ATTACHMENT_MAX_FILES, {
      limits: { fileSize: PORTAL_ATTACHMENT_MAX_BYTES + 1, files: PORTAL_ATTACHMENT_MAX_FILES },
    }),
  )
  manifest(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
    @UploadedFiles() uploads: Express.Multer.File[] | undefined,
  ): Promise<PortalCommunicationDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { profile } = await this.access.contractOr404(tx, req, contractId);
      const body = parseBody(portalManifestationSchema, parseJson(raw));
      this.requireAction(profile);
      const accountId = this.account(tenant);
      if (body.occurrenceId) {
        const { rows } = await tx.execute(sql`
          select 1 from contracts.contract_occurrences o
          join contracts.portal_shares ps on ps.tenant_id = o.tenant_id
            and ps.resource_type = 'occurrence' and ps.resource_id = o.id
            and ps.revoked_at is null and ps.contract_id = ${contractId}
          where o.id = ${body.occurrenceId} and o.contract_id = ${contractId}
            and o.status <> 'cancelada'`);
        if (!rows[0]) fieldError('occurrenceId', 'ocorrência não encontrada neste contrato');
      }
      const { rows: acc } = await tx.execute<{ full_name: string }>(sql`
        select full_name from contracts.portal_accounts where id = ${accountId}`);
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.occurrence_communications
          (tenant_id, contract_id, occurrence_id, kind, supplier_id, recipient_name, subject, body,
           status, origin, portal_account_id, received_at, created_by, updated_by)
        values (${tenant.tenantId}, ${contractId}, ${body.occurrenceId ?? null},
          'manifestacao_fornecedor', ${tenant.external!.supplierId}, 'Gestão do contrato',
          ${body.subject}, ${`${body.body}\n\n— ${acc[0]?.full_name ?? 'Contratada'}, pelo Portal do Contratado`},
          'recebida', 'contratada', ${accountId}, now(), ${accountId}, ${accountId})
        returning id`);
      const id = rows[0]!.id;
      const attached = await storePortalAttachments(tx, tenant, this.files, uploads ?? [], {
        contractId,
        communicationId: id,
        accountId,
      });
      if (body.occurrenceId) {
        await tx.execute(sql`
          update contracts.contract_occurrences set status = 'em_analise', updated_by = ${accountId}
          where id = ${body.occurrenceId} and status = 'aguardando_manifestacao'`);
      }
      await this.audit.record(tx, tenant, {
        action: 'portal_manifestation.created',
        entityType: 'occurrence_communication',
        entityId: id,
        after: { contractId, occurrenceId: body.occurrenceId ?? null, attachments: attached },
      });
      const { rows: c } = await tx.execute<{ number: string }>(sql`
        select number from contracts.contracts where id = ${contractId}`);
      await this.notifyTeam(
        tx,
        tenant,
        contractId,
        `Manifestação da contratada no contrato ${c[0]?.number ?? ''}: ${body.subject}`.slice(
          0,
          200,
        ),
        `/fiscalizacao/comunicacoes/${id}`,
      );
      return this.toDetail(tx, (await this.load(tx, tenant, req, id)).row, profile);
    });
  }

  @Get('communications/:id/attachments/:attachmentId/file')
  @Portal()
  async attachment(
    @CurrentTenant() tenant: TenantRequestContext,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      await this.load(tx, tenant, req, id);
      const { rows } = await tx.execute<{ file_id: string }>(sql`
        select file_id from contracts.portal_communication_attachments
        where id = ${attachmentId} and communication_id = ${id}`);
      if (!rows[0]) throw new ProblemException('notFound', 'Anexo não encontrado.');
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

  /**
   * Comunicação visível à conta. Inexistente, de contrato não concedido ou não enviada pelo portal
   * dão o mesmo 404 (e a tentativa fica no log de acesso, pela checagem do contrato).
   */
  private async load(
    tx: Transaction,
    tenant: TenantRequestContext,
    req: Request,
    id: string,
    lock = false,
  ): Promise<{ row: DetailRow; profile: PortalProfile }> {
    const accountId = this.account(tenant);
    const { rows: base } = await tx.execute<{ contract_id: string }>(sql`
      select contract_id from contracts.occurrence_communications where id = ${id}`);
    if (!base[0]) throw NOT_FOUND();
    const { profile } = await this.access.contractOr404(tx, req, base[0].contract_id);
    if (lock) {
      await tx.execute(sql`
        select 1 from contracts.occurrence_communications where id = ${id} for update`);
    }
    const { rows } = await tx.execute<DetailRow>(sql`
      select x.*, d.body, d.recipient_name, ack.full_name as acknowledged_by, d.response_text,
        d.response_received_at, rsp.full_name as response_by, aut.full_name as author
      from (${SELECT(accountId)} and m.id = ${id}) x
      join contracts.occurrence_communications d on d.id = x.id
      left join contracts.portal_accounts ack on ack.id = d.acknowledged_by_account
      left join contracts.portal_accounts rsp on rsp.id = d.response_by_account
      left join contracts.portal_accounts aut on aut.id = d.portal_account_id`);
    if (!rows[0]) throw NOT_FOUND();
    return { row: rows[0], profile };
  }

  private async toDetail(
    tx: Transaction,
    r: DetailRow,
    profile: PortalProfile,
  ): Promise<PortalCommunicationDetail> {
    const open = r.origin === 'orgao' && OPEN.includes(r.status);
    return {
      ...toItem(r),
      body: r.body,
      recipientName: r.recipient_name,
      acknowledgedBy: r.acknowledged_by,
      responseText: r.response_text,
      responseReceivedAt: iso(r.response_received_at),
      responseBy: r.response_by,
      author: r.author,
      attachments: (await portalAttachments(tx, r.id)).map((a) => ({
        id: a.id,
        name: a.name,
        sizeBytes: a.sizeBytes,
        status: a.status,
        sentAt: a.sentAt,
      })),
      can: {
        acknowledge: profile === 'atuacao' && open && !r.acknowledged_at,
        respond: profile === 'atuacao' && open,
      },
    };
  }

  /** Aviso no sistema para gestor e fiscais com designação vigente no contrato. */
  private async notifyTeam(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    title: string,
    href: string,
  ): Promise<void> {
    await tx.execute(sql`
      insert into core.notifications (tenant_id, user_id, type, title, payload, channel)
      select distinct ${tenant.tenantId}::uuid, m.user_id, 'contratos.portal_contratada',
        ${title}, ${JSON.stringify({ href })}::jsonb, 'in_app'
      from contracts.contract_designations d
      join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
      where d.contract_id = ${contractId} and d.revoked_at is null
        and d.starts_on <= current_date and (d.ends_on is null or d.ends_on >= current_date)
        and m.status = 'active'`);
  }
}
