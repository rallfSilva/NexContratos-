import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  COMMUNICATION_KINDS,
  SEND_CHANNELS,
  communicationCreateSchema,
  communicationDecisionSchema,
  communicationListQuerySchema,
  communicationReceiptSchema,
  communicationResponseSchema,
  communicationSendSchema,
  communicationUpdateSchema,
  reasonBodySchema,
  type CommunicationDetail,
  type CommunicationSummary,
  type SendChannel,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { SegregationOfDutiesService } from '../../../core/access/sod.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { FilesService } from '../../../core/files/files.service';
import { OutboxService } from '../../../core/outbox/outbox.service';
import { portalAttachments, streamFile } from '../portal/portal-attachments';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import {
  COMMUNICATION_SELECT,
  type CommunicationRow,
  listCommunications,
  toCommunication,
} from './communications.queries';
import { iso, recordHistory } from './record-history';
import { addDays, guardRecord } from './shared';
import { PortalNotifier } from '../portal/portal-notify';

const READ = 'contracts:inspection:read';
const DRAFT = 'contracts:communication:draft';
const APPROVE = 'contracts:communication:approve';

interface DetailRow extends CommunicationRow {
  recipient_email: string | null;
  body: string;
  response_days: number | null;
  status_reason: string | null;
  submitted_at: Date | null;
  submitted_by: string | null;
  submitted_by_name: string | null;
  approved_at: Date | null;
  approved_by_name: string | null;
  send_channel: SendChannel | null;
  sent_by_name: string | null;
  received_at: Date | null;
  response_text: string | null;
  response_received_at: Date | null;
  acknowledged_at: Date | null;
  acknowledged_by_name: string | null;
  response_by_name: string | null;
  portal_author_name: string | null;
  version: number;
}

const label = (r: { number: number; year: number }) => `${r.number}/${r.year}`;

/**
 * Comunicações ao fornecedor (fase 05): o fiscal elabora, o gestor designado aprova (nunca quem
 * elaborou) e o envio é registrado pelo meio usado, com o prazo de resposta em dias corridos a
 * partir do envio. Pelo sistema, o e-mail sai pelo worker; por ofício ou protocolo, registra-se
 * a data e a referência. Depois do envio, nada no texto muda: registra-se o recebimento e a
 * manifestação do fornecedor.
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class CommunicationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly outbox: OutboxService,
    private readonly sod: SegregationOfDutiesService,
    private readonly files: FilesService,
    private readonly notifier: PortalNotifier,
  ) {}

  @Get('communications')
  @RequirePermission(READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: CommunicationSummary[] }> {
    const q = parseQuery(communicationListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`m.contract_id = ${q.contractId}`);
      if (q.occurrenceId) where.push(sql`m.occurrence_id = ${q.occurrenceId}`);
      if (q.status) where.push(sql`m.status = ${q.status}`);
      if (q.overdue === 'true') {
        where.push(sql`m.status in ('enviada', 'recebida', 'prazo_esgotado')
          and m.response_due_on < (now() at time zone 'America/Sao_Paulo')::date`);
      }
      return { items: await listCommunications(tx, sql.join(where, sql` and `), q.limit) };
    });
  }

  @Get('communications/:id')
  @RequirePermission(READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CommunicationDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const r = await this.loadVisible(tx, tenant, id);
      return {
        ...toCommunication(r),
        recipientEmail: r.recipient_email,
        body: r.body,
        responseDays: r.response_days,
        statusReason: r.status_reason,
        submittedAt: iso(r.submitted_at),
        submittedBy: r.submitted_by_name,
        approvedAt: iso(r.approved_at),
        approvedBy: r.approved_by_name,
        sendChannel: r.send_channel,
        sentBy: r.sent_by_name,
        receivedAt: iso(r.received_at),
        responseText: r.response_text,
        responseReceivedAt: iso(r.response_received_at),
        acknowledgedAt: iso(r.acknowledged_at),
        acknowledgedBy: r.acknowledged_by_name,
        responseBy: r.response_by_name,
        portalAuthor: r.portal_author_name,
        portalAttachments: await portalAttachments(tx, id),
        version: r.version,
        myDesignationRoles: await this.access.designationRoles(tx, tenant, r.contract_id),
        history: await recordHistory(tx, [id]),
      };
    });
  }

  /** Elabora o rascunho no contrato (com ou sem ocorrência de origem). */
  @Post('contracts/:id/communications')
  @RequirePermission(DRAFT)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(communicationCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const contract = await this.access.lockForInspection(tx, tenant, contractId, DRAFT);
      if (contract.status === 'cancelled') {
        throw new ProblemException('invalidState', 'Contrato cancelado não recebe comunicações.');
      }
      if (body.occurrenceId) {
        const { rows } = await tx.execute(sql`
          select 1 from contracts.contract_occurrences
          where id = ${body.occurrenceId} and contract_id = ${contractId}`);
        if (!rows[0]) fieldError('occurrenceId', 'ocorrência deste contrato não encontrada');
      }
      const { rows } = await tx.execute<{ id: string; number: number; year: number }>(sql`
        insert into contracts.occurrence_communications
          (tenant_id, contract_id, occurrence_id, kind, supplier_id, recipient_name,
           recipient_email, subject, body, response_days, created_by, updated_by)
        select ${tenant.tenantId}, c.id, ${body.occurrenceId ?? null}, ${body.kind}, c.supplier_id,
          ${body.recipientName}, ${body.recipientEmail ?? null}, ${body.subject}, ${body.body},
          ${body.responseDays ?? null}, ${tenant.userId}, ${tenant.userId}
        from contracts.contracts c where c.id = ${contractId}
        returning id, number, year`);
      const created = rows[0]!;
      await this.audit.record(tx, tenant, {
        action: 'communication.drafted',
        entityType: 'occurrence_communication',
        entityId: created.id,
        after: { contractId, ...body },
      });
      return { id: created.id, number: created.number, year: created.year };
    });
  }

  @Patch('communications/:id')
  @RequirePermission(DRAFT)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(communicationUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, DRAFT);
      if (m.status !== 'rascunho') {
        throw new ProblemException('invalidState', 'Só o rascunho é editado.');
      }
      const fields: [string, unknown][] = [
        ['kind', body.kind],
        ['recipient_name', body.recipientName],
        ['recipient_email', body.recipientEmail],
        ['subject', body.subject],
        ['body', body.body],
        ['response_days', body.responseDays],
      ];
      const set = fields
        .filter(([, v]) => v !== undefined)
        .map(([c, v]) => sql`${sql.raw(c)} = ${v as string | null}`);
      if (set.length > 0) {
        await tx.execute(sql`
          update contracts.occurrence_communications set ${sql.join(set, sql`, `)},
            updated_by = ${tenant.userId}
          where id = ${id}`);
      }
      await this.audit.record(tx, tenant, {
        action: 'communication.updated',
        entityType: 'occurrence_communication',
        entityId: id,
        after: body,
      });
      return { id };
    });
  }

  /** Envia o rascunho para aprovação do gestor. */
  @Post('communications/:id/submit')
  @RequirePermission(DRAFT)
  submit(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, DRAFT);
      if (m.status !== 'rascunho') {
        throw new ProblemException('invalidState', 'Só o rascunho vai para aprovação.');
      }
      await tx.execute(sql`
        update contracts.occurrence_communications
        set status = 'aguardando_aprovacao', submitted_at = now(), submitted_by = ${tenant.userId},
          status_reason = null, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'communication.submitted',
        entityType: 'occurrence_communication',
        entityId: id,
      });
      return { id, status: 'aguardando_aprovacao' };
    });
  }

  /** Quem enviou para aprovação recolhe o pedido para corrigir. */
  @Post('communications/:id/withdraw')
  @RequirePermission(DRAFT)
  withdraw(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, DRAFT);
      if (m.status !== 'aguardando_aprovacao') {
        throw new ProblemException('invalidState', 'A comunicação não está aguardando aprovação.');
      }
      if (m.submitted_by !== tenant.userId) {
        throw new ProblemException('forbidden', 'Só quem enviou para aprovação recolhe o pedido.');
      }
      await tx.execute(sql`
        update contracts.occurrence_communications
        set status = 'rascunho', submitted_at = null, submitted_by = null,
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'communication.withdrawn',
        entityType: 'occurrence_communication',
        entityId: id,
      });
      return { id, status: 'rascunho' };
    });
  }

  /** O gestor designado aprova ou devolve (com motivo); quem elaborou não aprova. */
  @Post('communications/:id/decision')
  @RequirePermission(APPROVE)
  decide(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(communicationDecisionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, APPROVE, { managerOnly: true });
      if (m.status !== 'aguardando_aprovacao') {
        throw new ProblemException('invalidState', 'A comunicação não está aguardando aprovação.');
      }
      await this.sod.assertDifferentUsers(tx, 'request_vs_approve', tenant.userId, m.submitted_by!);
      if (body.decision === 'aprovar') {
        await tx.execute(sql`
          update contracts.occurrence_communications
          set status = 'aprovada', approved_at = now(), approved_by = ${tenant.userId},
            status_reason = ${body.reason ?? null}, updated_by = ${tenant.userId}
          where id = ${id}`);
      } else {
        await tx.execute(sql`
          update contracts.occurrence_communications
          set status = 'rascunho', submitted_at = null, submitted_by = null,
            status_reason = ${body.reason ?? null}, updated_by = ${tenant.userId}
          where id = ${id}`);
      }
      await this.audit.record(tx, tenant, {
        action: body.decision === 'aprovar' ? 'communication.approved' : 'communication.returned',
        entityType: 'occurrence_communication',
        entityId: id,
        reason: body.reason ?? undefined,
      });
      return { id, status: body.decision === 'aprovar' ? 'aprovada' : 'rascunho' };
    });
  }

  /**
   * Registra o envio da comunicação aprovada. Pelo sistema, o e-mail sai pelo worker para o
   * endereço informado; nos demais meios, informa-se quando foi enviada e a referência.
   */
  @Post('communications/:id/send')
  @RequirePermission(DRAFT)
  send(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(communicationSendSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, DRAFT);
      if (m.status !== 'aprovada') {
        throw new ProblemException('invalidState', 'Só a comunicação aprovada é enviada.');
      }
      if (body.channel === 'email_sistema' && !m.recipient_email) {
        fieldError(
          'channel',
          'informe o e-mail do destinatário no rascunho para enviar pelo sistema',
        );
      }
      if ((body.channel === 'email_sistema' || body.channel === 'portal') && body.sentAt) {
        fieldError('sentAt', 'o envio pelo sistema é registrado na hora');
      }
      if (body.channel === 'portal') {
        // Só faz sentido com alguém da contratada com acesso em vigor ao contrato.
        const { rows: reach } = await tx.execute(sql`
          select 1 from contracts.portal_contract_grants g
          where g.contract_id = ${m.contract_id} and g.revoked_at is null
            and contracts.portal_can_access(g.account_id, g.contract_id)
          limit 1`);
        if (!reach[0]) {
          fieldError(
            'channel',
            'ninguém da contratada tem acesso em vigor a este contrato no portal; conceda o acesso ou use outro meio',
          );
        }
      }
      const sentAt = body.sentAt ? new Date(body.sentAt) : new Date();
      if (sentAt.getTime() > Date.now() + 5 * 60_000) {
        fieldError('sentAt', 'o envio não pode ser no futuro');
      }
      const { rows: day } = await tx.execute<{ d: string }>(sql`
        select (${sentAt.toISOString()}::timestamptz at time zone 'America/Sao_Paulo')::date::text as d`);
      const dueOn = m.response_days ? addDays(day[0]!.d, m.response_days) : null;
      await tx.execute(sql`
        update contracts.occurrence_communications
        set status = 'enviada', send_channel = ${body.channel}, sent_at = ${sentAt.toISOString()},
          sent_by = ${tenant.userId}, response_due_on = ${dueOn},
          status_reason = ${body.reference ?? null}, updated_by = ${tenant.userId}
        where id = ${id}`);
      if (body.channel === 'email_sistema') {
        await this.outbox.publish(tx, tenant, 'core.notification.email_requested', {
          to: m.recipient_email,
          subject: `${COMMUNICATION_KINDS[m.kind]} ${label(m)}: ${m.subject}`.slice(0, 200),
          text: `${m.body}\n\n---\nContrato ${m.contract_number}.${dueOn ? ` Prazo para resposta: ${dueOn.split('-').reverse().join('/')} (dias corridos).` : ''}`,
        });
      }
      if (body.channel === 'portal') {
        await this.notifier.toContractor(tx, tenant, {
          contractId: m.contract_id,
          category: 'comunicacao',
          title: `Nova comunicação ${label(m)} do órgão no contrato ${m.contract_number}`,
          href: `/comunicacoes/${id}`,
          key: `comunicacao:${id}`,
        });
      }
      if (m.occurrence_id && m.response_days) {
        await tx.execute(sql`
          update contracts.contract_occurrences set status = 'aguardando_manifestacao',
            updated_by = ${tenant.userId}
          where id = ${m.occurrence_id}
            and status in ('aberta', 'em_analise', 'em_tratamento', 'reaberta')`);
      }
      await this.audit.record(tx, tenant, {
        action: 'communication.sent',
        entityType: 'occurrence_communication',
        entityId: id,
        after: {
          channel: body.channel,
          sentAt: sentAt.toISOString(),
          reference: body.reference,
          dueOn,
        },
      });
      await this.timeline.record(
        tx,
        tenant,
        m.contract_id,
        'communication_sent',
        `${COMMUNICATION_KINDS[m.kind]} ${label(m)} enviada a ${m.recipient_name} (${SEND_CHANNELS[body.channel].toLowerCase()})${dueOn ? `, resposta até ${dueOn.split('-').reverse().join('/')}` : ''}`,
        { communicationId: id, channel: body.channel, responseDueOn: dueOn },
      );
      return { id, status: 'enviada', responseDueOn: dueOn };
    });
  }

  /** Confirmação de recebimento pelo fornecedor (aviso de leitura, protocolo, AR). */
  @Post('communications/:id/receipt')
  @RequirePermission(DRAFT)
  receipt(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(communicationReceiptSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, DRAFT);
      if (m.status !== 'enviada') {
        throw new ProblemException('invalidState', 'Só a comunicação enviada tem recebimento.');
      }
      if (m.sent_at && new Date(body.receivedAt) < new Date(m.sent_at)) {
        fieldError('receivedAt', 'o recebimento não pode ser antes do envio');
      }
      await tx.execute(sql`
        update contracts.occurrence_communications
        set status = 'recebida', received_at = ${body.receivedAt}, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'communication.received',
        entityType: 'occurrence_communication',
        entityId: id,
        after: body,
      });
      return { id, status: 'recebida' };
    });
  }

  /** Registra a manifestação do fornecedor (também depois do prazo esgotado). */
  @Post('communications/:id/response')
  @RequirePermission(DRAFT)
  respond(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(communicationResponseSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, DRAFT);
      if (!['enviada', 'recebida', 'prazo_esgotado'].includes(m.status)) {
        throw new ProblemException('invalidState', 'A comunicação não aguarda manifestação.');
      }
      if (m.sent_at && new Date(body.responseReceivedAt) < new Date(m.sent_at)) {
        fieldError('responseReceivedAt', 'a manifestação não pode ser antes do envio');
      }
      await tx.execute(sql`
        update contracts.occurrence_communications
        set status = 'respondida', received_at = coalesce(received_at, ${body.responseReceivedAt}),
          response_text = ${body.responseText}, response_received_at = ${body.responseReceivedAt},
          response_registered_by = ${tenant.userId}, updated_by = ${tenant.userId}
        where id = ${id}`);
      if (m.occurrence_id) {
        await tx.execute(sql`
          update contracts.contract_occurrences set status = 'em_analise',
            updated_by = ${tenant.userId}
          where id = ${m.occurrence_id} and status = 'aguardando_manifestacao'`);
      }
      await this.audit.record(tx, tenant, {
        action: 'communication.answered',
        entityType: 'occurrence_communication',
        entityId: id,
        after: { responseReceivedAt: body.responseReceivedAt },
      });
      return { id, status: 'respondida' };
    });
  }

  /** Baixa um anexo enviado pela contratada no portal. */
  @Get('communications/:id/portal-attachments/:attachmentId/file')
  @RequirePermission(READ)
  async attachment(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.tenantDb.run(tenant, async (tx) => {
      await this.loadVisible(tx, tenant, id);
      const { rows } = await tx.execute<{ file_id: string }>(sql`
        select file_id from contracts.portal_communication_attachments
        where id = ${attachmentId} and communication_id = ${id}`);
      if (!rows[0]) throw new ProblemException('notFound', 'Anexo não encontrado.');
      return this.files.open(tx, rows[0].file_id);
    });
    return streamFile(res, file);
  }

  /** Cancela antes do envio, com motivo. */
  @Post('communications/:id/cancel')
  @RequirePermission(DRAFT)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.loadForWrite(tx, tenant, id, DRAFT);
      if (!['rascunho', 'aguardando_aprovacao', 'aprovada'].includes(m.status)) {
        throw new ProblemException(
          'invalidState',
          'Comunicação enviada não é cancelada; registre a manifestação ou o prazo esgotado.',
        );
      }
      await guardRecord(
        tx.execute(sql`
          update contracts.occurrence_communications
          set status = 'cancelada', status_reason = ${body.reason}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'communication.cancelled',
        entityType: 'occurrence_communication',
        entityId: id,
        reason: body.reason,
      });
      return { id, status: 'cancelada' };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async loadVisible(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<DetailRow & { contract_number: string }> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<DetailRow>(sql`
      select base.*, d.recipient_email, d.body, d.response_days, d.status_reason, d.submitted_at,
        d.submitted_by, su.full_name as submitted_by_name, d.approved_at,
        au.full_name as approved_by_name, d.send_channel, sn.full_name as sent_by_name,
        d.received_at, d.response_text, d.response_received_at, d.version, d.acknowledged_at,
        ack.full_name as acknowledged_by_name, rsp.full_name as response_by_name,
        aut.full_name as portal_author_name
      from (${COMMUNICATION_SELECT} where m.id = ${id} and c.deleted_at is null and ${v.where}) base
      join contracts.occurrence_communications d on d.id = base.id
      left join contracts.portal_accounts ack on ack.id = d.acknowledged_by_account
      left join contracts.portal_accounts rsp on rsp.id = d.response_by_account
      left join contracts.portal_accounts aut on aut.id = d.portal_account_id
      left join core.users su on su.id = d.submitted_by
      left join core.users au on au.id = d.approved_by
      left join core.users sn on sn.id = d.sent_by`);
    if (!rows[0]) throw new ProblemException('notFound', 'Comunicação não encontrada.');
    return rows[0];
  }

  private async loadForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
    opts: { managerOnly?: boolean } = {},
  ) {
    const m = await this.loadVisible(tx, tenant, id);
    await this.access.lockForInspection(tx, tenant, m.contract_id, permission, opts);
    await tx.execute(
      sql`select 1 from contracts.occurrence_communications where id = ${id} for update`,
    );
    return this.loadVisible(tx, tenant, id);
  }
}
