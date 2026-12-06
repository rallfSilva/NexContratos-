import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type AiContextType,
  type AiConversationSummary,
  type AiConversationView,
  type AiMessageView,
  type AiStreamEvent,
  aiAskSchema,
  aiConversationCreateSchema,
  aiFeedbackSchema,
} from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import { loadAiSettings } from '@nexmind/database/ai';
import type { Response } from 'express';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { sqlRunner } from '../reports/report-center.controller';
import { AI_USE } from './ai-settings.controller';
import { AssistantService, toMessageView } from './assistant.service';

interface ConversationRow extends Record<string, unknown> {
  id: string;
  title: string;
  context_type: AiContextType | null;
  context_id: string | null;
  created_at: Date | string;
  last_message_at: Date | string;
}

/**
 * Assistente do NexMind AI (fase 12, entrega 3): conversas de cada pessoa, resposta em streaming
 * (uma linha JSON por evento) com fontes conferidas, e avaliação "ajudou / não ajudou".
 */
@ApiTags('NexMind AI')
@Controller({ path: 'ai/conversations', version: '1' })
@RequireModule('contracts.ai')
@RequirePermission(AI_USE)
export class AssistantController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly assistant: AssistantService,
  ) {}

  @Get()
  list(@CurrentTenant() tenant: TenantRequestContext): Promise<{ items: AiConversationSummary[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<ConversationRow>(sql`
        select id, title, context_type, context_id, created_at, last_message_at
        from contracts.ai_conversations where membership_id = ${tenant.membershipId}
        order by last_message_at desc limit 50`);
      return {
        items: rows.map((r) => ({
          id: r.id,
          title: r.title,
          contextType: r.context_type,
          contextId: r.context_id,
          contextLabel: null,
          createdAt: new Date(r.created_at).toISOString(),
          lastMessageAt: new Date(r.last_message_at).toISOString(),
        })),
      };
    });
  }

  @Post()
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<AiConversationSummary> {
    const body = parseBody(aiConversationCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const type = body.contextType ?? null;
      const contextId = body.contextId ?? null;
      const label = await this.assistant.contextLabel(tx, tenant, type, contextId);
      if (type && !label) {
        throw new ProblemException(
          'notFound',
          'Registro de contexto não encontrado no seu alcance.',
        );
      }
      const { rows } = await tx.execute<ConversationRow>(sql`
        insert into contracts.ai_conversations (tenant_id, membership_id, user_id, title,
          context_type, context_id)
        values (core.current_tenant_id(), ${tenant.membershipId}, ${tenant.userId},
          ${label ? `Sobre ${label}` : 'Nova conversa'}, ${type}, ${contextId})
        returning id, title, context_type, context_id, created_at, last_message_at`);
      const r = rows[0]!;
      return {
        id: r.id,
        title: r.title,
        contextType: r.context_type,
        contextId: r.context_id,
        contextLabel: label,
        createdAt: new Date(r.created_at).toISOString(),
        lastMessageAt: new Date(r.last_message_at).toISOString(),
      };
    });
  }

  @Get(':id')
  get(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AiConversationView> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.assistant.ownConversation(tx, tenant, id);
      const { rows } = await tx.execute<ConversationRow>(sql`
        select id, title, context_type, context_id, created_at, last_message_at
        from contracts.ai_conversations where id = ${id}`);
      const c = rows[0]!;
      const { rows: messages } = await tx.execute<Parameters<typeof toMessageView>[0]>(sql`
        select id, role, content, status, sources, tools, flags, feedback, created_at
        from contracts.ai_messages where conversation_id = ${id} order by created_at, id`);
      const settings = await loadAiSettings(sqlRunner(tx));
      return {
        id: c.id,
        title: c.title,
        contextType: c.context_type,
        contextId: c.context_id,
        contextLabel: await this.assistant.contextLabel(tx, tenant, c.context_type, c.context_id),
        createdAt: new Date(c.created_at).toISOString(),
        lastMessageAt: new Date(c.last_message_at).toISOString(),
        messages: messages.map(toMessageView),
        retentionDays: settings.conversationRetentionDays,
      };
    });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.tenantDb.run(tenant, async (tx) => {
      await this.assistant.ownConversation(tx, tenant, id);
      await tx.execute(sql`delete from contracts.ai_conversations where id = ${id}`);
    });
  }

  /** Pergunta: responde em streaming (NDJSON). Erros antes do início saem como problema. */
  @Post(':id/messages')
  async ask(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const { question } = parseBody(aiAskSchema, raw);
    await this.tenantDb.run(tenant, (tx) => this.assistant.ownConversation(tx, tenant, id));
    res.status(200);
    res.setHeader('content-type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const emit = (e: AiStreamEvent) => {
      if (!res.writableEnded) res.write(`${JSON.stringify(e)}\n`);
    };
    try {
      await this.assistant.ask(tenant, id, question, emit, controller.signal);
    } catch {
      emit({ type: 'erro', detail: 'Não foi possível concluir a resposta.', message: null });
    } finally {
      res.end();
    }
  }

  @Post(':id/messages/:messageId/feedback')
  @HttpCode(200)
  feedback(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Body() raw: unknown,
  ): Promise<AiMessageView> {
    const body = parseBody(aiFeedbackSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.assistant.ownConversation(tx, tenant, id);
      const { rows } = await tx.execute<Parameters<typeof toMessageView>[0]>(sql`
        update contracts.ai_messages set feedback = ${body.feedback},
          feedback_reason = ${body.reason ?? null}
        where id = ${messageId} and conversation_id = ${id} and role = 'assistente'
        returning id, role, content, status, sources, tools, flags, feedback, created_at`);
      if (!rows[0]) throw new ProblemException('notFound', 'Resposta não encontrada.');
      return toMessageView(rows[0]);
    });
  }
}
