import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type AiDocumentSearchResult,
  type AiIndexOverview,
  type AiIndexStatusName,
  type AiReindexScope,
  aiDocumentSearchQuerySchema,
  aiReindexSchema,
} from '@nexmind/contracts';
import { type SQL, sql } from '@nexmind/database';
import { AiBlockedError, aiEmbed } from '@nexmind/database/ai';
import { AiProviderError } from '@nexmind/shared/ai';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { DOCUMENT_READ, DocumentAccess } from '../documents/document-access.service';
import { AI_CONFIGURE, AI_USE } from './ai-settings.controller';
import { AiService } from './ai.service';
import { groupHits, searchChunks } from './document-search';

/** Documentos por pedido de reindexação (o resto fica para o próximo pedido). */
const REINDEX_LIMIT = 5_000;

/**
 * Busca por sentido no repositório de documentos e acompanhamento da indexação (fase 12,
 * entrega 2). A busca roda sempre dentro do alcance da pessoa; sem IA disponível, cai para a busca
 * por palavras nos mesmos fragmentos e diz por quê.
 */
@ApiTags('NexMind AI')
@Controller({ path: 'ai/documents', version: '1' })
@RequireModule('contracts.ai')
export class AiDocumentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly documents: DocumentAccess,
    private readonly audit: AuditService,
    private readonly ai: AiService,
  ) {}

  @Get('search')
  @RequirePermission(DOCUMENT_READ, AI_USE)
  async search(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<AiDocumentSearchResult> {
    const { q, limit, ...filters } = parseQuery(aiDocumentSearchQuerySchema, raw);
    const embedder = this.ai.providers.embedding;
    let vector: number[] | null = null;
    let notice: string | null = null;
    try {
      // só a pergunta vai ao provedor; nenhum documento sai nesta chamada
      const { result } = await aiEmbed(
        this.ai.withQuery(tenant),
        embedder,
        { feature: 'documentos', operation: 'busca', userId: tenant.userId },
        [q],
        'consulta',
      );
      vector = result.vectors[0] ?? null;
    } catch (err) {
      if (err instanceof AiBlockedError) notice = err.message;
      else if (err instanceof AiProviderError) {
        notice = 'O serviço de IA não respondeu agora.';
      } else throw err;
    }
    const hits = await this.tenantDb.run(tenant, async (tx) =>
      searchChunks(tx, {
        visibility: await this.documents.visibility(tx, tenant),
        query: q,
        vector,
        embeddingModel: vector ? (embedder?.model ?? null) : null,
        filters,
        limit: limit * 3,
        maxDistance: this.ai.searchMaxDistance,
      }),
    );
    return {
      mode: vector ? 'sentido' : 'palavras',
      notice: notice ? `${notice} Resultados pela busca por palavras.` : null,
      items: groupHits(hits, limit),
    };
  }

  @Get('index')
  @RequirePermission(AI_CONFIGURE)
  index(@CurrentTenant() tenant: TenantRequestContext): Promise<AiIndexOverview> {
    const embedder = this.ai.providers.embedding;
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: byStatus } = await tx.execute<{ status: AiIndexStatusName; n: number }>(sql`
        select s.status, count(*)::int as n from contracts.ai_document_index_state s
        group by s.status order by s.status`);
      const { rows: notQueued } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from contracts.document_index i
        where i.is_current and i.extracted_text is not null
          and not exists (select 1 from contracts.ai_document_index_state s
            where s.document_id = i.id)`);
      const { rows: outdated } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from contracts.ai_document_chunks c
        where c.embedding is not null
          and c.embedding_model is distinct from ${embedder?.model ?? null}`);
      const { rows: failures } = await tx.execute<{
        document_id: string;
        protocol: string;
        title: string;
        status: AiIndexStatusName;
        detail: string | null;
        updated_at: Date | string;
      }>(sql`
        select s.document_id, i.protocol, i.title, s.status, s.detail, s.updated_at
        from contracts.ai_document_index_state s
        join contracts.document_index i on i.id = s.document_id
        where s.status in ('falha', 'pendente')
        order by s.updated_at desc limit 50`);
      return {
        embeddingConfigured: !!embedder,
        embeddingModel: embedder?.model ?? null,
        notQueued: notQueued[0]!.n,
        byStatus: byStatus.map((r) => ({ status: r.status, documents: r.n })),
        outdatedChunks: embedder ? outdated[0]!.n : 0,
        failures: failures.map((r) => ({
          documentId: r.document_id,
          protocol: r.protocol,
          title: r.title,
          status: r.status,
          detail: r.detail,
          updatedAt: new Date(r.updated_at).toISOString(),
        })),
      };
    });
  }

  /** Pede a (re)indexação em lote, em baixa prioridade; a busca continua no ar. */
  @Post('reindex')
  @RequirePermission(AI_CONFIGURE)
  reindex(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<{ queued: number; limit: number }> {
    const { scope } = parseBody(aiReindexSchema, raw);
    const model = this.ai.providers.embedding?.model ?? null;
    const conditions: Record<AiReindexScope, SQL> = {
      pendentes: sql`(s.document_id is null or s.status = 'pendente')`,
      falhas: sql`s.status = 'falha'`,
      modelo: sql`exists (select 1 from contracts.ai_document_chunks c
        where c.document_id = i.id and c.embedding is not null
          and c.embedding_model is distinct from ${model})`,
      todos: sql`true`,
    };
    return this.tenantDb.run(tenant, async (tx) => {
      if (scope === 'todos') {
        // refaz também os fragmentos (texto e páginas), não só os embeddings
        await tx.execute(sql`update contracts.ai_document_index_state set text_hash = null`);
      }
      const { rows } = await tx.execute<{ n: number }>(sql`
        with picked as (
          select i.id from contracts.document_index i
          left join contracts.ai_document_index_state s on s.document_id = i.id
          where i.is_current and i.extracted_text is not null and ${conditions[scope]}
          order by i.id limit ${REINDEX_LIMIT}
        ), queued as (
          insert into core.outbox_events (tenant_id, event_type, payload, actor_user_id)
          select core.current_tenant_id(), 'contracts.ai.document_index_requested',
            jsonb_build_object('documentId', p.id), ${tenant.userId}
          from picked p
          returning 1
        )
        select count(*)::int as n from queued`);
      const queued = rows[0]!.n;
      await this.audit.record(tx, tenant, {
        action: 'ai.documents.reindex_requested',
        entityType: 'ai_settings',
        entityId: undefined,
        after: { scope, queued },
      });
      return { queued, limit: REINDEX_LIMIT };
    });
  }
}
