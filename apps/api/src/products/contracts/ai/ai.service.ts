import { Inject, Injectable } from '@nestjs/common';
import { type Transaction } from '@nexmind/database';
import {
  type AiCallContext,
  AiBlockedError,
  aiEmbed,
  aiGenerate,
  type WithQuery,
} from '@nexmind/database/ai';
import {
  type AiEmbeddingKind,
  type AiGenerateOptions,
  type AiGenerateRequest,
  AiProviderError,
  type AiProviders,
  createAiProviders,
} from '@nexmind/shared/ai';
import { ProblemException } from '../../../common/problem/problem.exception';
import { ENV } from '../../../config/config.module';
import type { Env } from '../../../config/env';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { sqlRunner } from '../reports/report-center.controller';

/** Provedores de IA montados a partir do ambiente (substituíveis nos testes). */
export const AI_PROVIDERS = Symbol('AI_PROVIDERS');

export const aiProvidersFactory = {
  provide: AI_PROVIDERS,
  inject: [ENV],
  useFactory: (env: Env): AiProviders => createAiProviders(env),
};

/**
 * Porta única da API para os provedores de IA: liberação, cota e registro de uso (gateway do
 * pacote database), com a chamada fora da transação. Erros viram problemas da API com a causa
 * em português, sem detalhe do provedor.
 */
@Injectable()
export class AiService {
  constructor(
    @Inject(AI_PROVIDERS) readonly providers: AiProviders,
    private readonly tenantDb: TenantDb,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Corte de distância da busca por sentido (calibrável por ambiente). */
  get searchMaxDistance(): number {
    return this.env.AI_SEARCH_MAX_DISTANCE;
  }

  withQuery(tenant: TenantRequestContext): WithQuery {
    return (work) => this.tenantDb.run(tenant, (tx: Transaction) => work(sqlRunner(tx)));
  }

  async generate(
    tenant: TenantRequestContext,
    ctx: Omit<AiCallContext, 'userId'>,
    req: AiGenerateRequest,
    opts?: AiGenerateOptions,
  ) {
    try {
      return await aiGenerate(
        this.withQuery(tenant),
        this.providers.text,
        { ...ctx, userId: tenant.userId },
        req,
        opts,
      );
    } catch (err) {
      throw toProblem(err);
    }
  }

  async embed(
    tenant: TenantRequestContext,
    ctx: Omit<AiCallContext, 'userId'>,
    texts: string[],
    kind: AiEmbeddingKind,
  ) {
    try {
      return await aiEmbed(
        this.withQuery(tenant),
        this.providers.embedding,
        { ...ctx, userId: tenant.userId },
        texts,
        kind,
      );
    } catch (err) {
      throw toProblem(err);
    }
  }
}

export function toProblem(err: unknown): unknown {
  if (err instanceof AiBlockedError) {
    const code = err.reason === 'limite_minuto' ? 'aiRateLimited' : 'aiBlocked';
    return new ProblemException(code, err.message, { reason: err.reason });
  }
  if (err instanceof AiProviderError) {
    if (err.kind === 'limite_provedor') {
      return new ProblemException(
        'aiRateLimited',
        'O provedor de IA está com muitos pedidos. Tente de novo em alguns minutos.',
        { reason: err.kind },
      );
    }
    if (err.kind === 'nao_configurado') {
      return new ProblemException(
        'aiBlocked',
        'O serviço de IA não aceitou a configuração da plataforma. A equipe NexMind foi avisada pelo registro de uso.',
        { reason: err.kind },
      );
    }
    return new ProblemException(
      'aiProviderFailed',
      'O serviço de IA não respondeu. Nada foi gerado; tente de novo em alguns minutos.',
      { reason: err.kind },
    );
  }
  return err;
}
