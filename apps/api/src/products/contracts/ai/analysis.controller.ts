import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type AiAnalysisView,
  aiAnalysisListQuerySchema,
  aiAnalysisRequestSchema,
} from '@nexmind/contracts';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { AI_ANALYZE } from './ai-settings.controller';
import { AnalysisService } from './analysis.service';

/**
 * Análises com apoio de IA (fase 12, entrega 4): resumo e cláusulas de contrato ou documento,
 * comparação de versões e sugestão de campos. Nada é aplicado ao cadastro: campos sugeridos
 * aguardam confirmação na tela do documento.
 */
@ApiTags('NexMind AI')
@Controller({ path: 'ai/analyses', version: '1' })
@RequireModule('contracts.ai')
@RequirePermission(AI_ANALYZE)
export class AnalysisController {
  constructor(private readonly analyses: AnalysisService) {}

  @Get()
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<AiAnalysisView[]> {
    const q = parseQuery(aiAnalysisListQuerySchema, raw);
    return this.analyses.list(tenant, q.entityType, q.entityId);
  }

  @Get(':id')
  get(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AiAnalysisView> {
    return this.analyses.get(tenant, id);
  }

  @Post()
  @ZodBody(aiAnalysisRequestSchema)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<AiAnalysisView> {
    return this.analyses.analyze(tenant, parseBody(aiAnalysisRequestSchema, raw));
  }
}
