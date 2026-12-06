import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type AiDraftSummary,
  type AiDraftView,
  type ReportIssuance,
  aiDraftCreateSchema,
  aiDraftListQuerySchema,
  aiDraftUpdateSchema,
} from '@nexmind/contracts';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { AI_DRAFT } from './ai-settings.controller';
import { DraftService } from './draft.service';

/**
 * Minutas assistidas (fase 12, entrega 6): comunicação à contratada, pedido de esclarecimento,
 * resumo de alterações e relatório de acompanhamento, redigidos a partir dos registros do
 * sistema. A pessoa revisa, edita e exporta; nada é enviado nem assinado.
 */
@ApiTags('NexMind AI')
@Controller({ path: 'ai/drafts', version: '1' })
@RequireModule('contracts.ai')
@RequirePermission(AI_DRAFT)
export class DraftController {
  constructor(private readonly drafts: DraftService) {}

  @Get()
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<AiDraftSummary[]> {
    return this.drafts.list(tenant, parseQuery(aiDraftListQuerySchema, raw).contractId);
  }

  @Get(':id')
  get(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AiDraftView> {
    return this.drafts.get(tenant, id);
  }

  @Post()
  @ZodBody(aiDraftCreateSchema)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<AiDraftView> {
    return this.drafts.create(tenant, parseBody(aiDraftCreateSchema, raw));
  }

  @Put(':id')
  @ZodBody(aiDraftUpdateSchema)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<AiDraftView> {
    return this.drafts.update(tenant, id, parseBody(aiDraftUpdateSchema, raw));
  }

  @Post(':id/export')
  export(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReportIssuance> {
    return this.drafts.export(tenant, id);
  }
}
