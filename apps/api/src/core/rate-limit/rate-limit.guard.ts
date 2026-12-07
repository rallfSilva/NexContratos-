import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { ProblemException } from '../../common/problem/problem.exception';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { type RateLimitPolicy, type RateLimitRule, rateLimitRules } from './rate-limit.policies';
import { RateLimiterService } from './rate-limiter.service';

export const RATE_LIMIT_KEY = 'nexmind:rate-limit';

/**
 * Aplica as políticas de limite de requisições à rota ou ao controlador (a do método substitui a
 * do controlador). Sem o decorator, a rota não conta nada.
 */
export const RateLimit = (...policies: RateLimitPolicy[]) => SetMetadata(RATE_LIMIT_KEY, policies);

/**
 * Roda depois da autenticação: conta por IP sempre e por conta quando há token. Ao passar do
 * limite responde 429 com `Retry-After`.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly rules: Record<RateLimitPolicy, RateLimitRule[]>;

  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiterService,
    @Inject(ENV) env: Env,
  ) {
    this.rules = rateLimitRules(env);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policies = this.reflector.getAllAndOverride<RateLimitPolicy[] | undefined>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!policies?.length) return true;

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const ip = req.ip ?? req.socket?.remoteAddress ?? 'desconhecido';
    const account = req.auth?.subject;

    let blocked = 0;
    for (const policy of policies) {
      for (const rule of this.rules[policy]) {
        const identity = rule.by === 'ip' ? `ip:${ip}` : account ? `sub:${account}` : null;
        if (!identity) continue;
        const hit = await this.limiter.hit(
          `${policy}:${rule.by}`,
          identity,
          rule.limit,
          rule.windowSeconds,
        );
        if (!hit.allowed) blocked = Math.max(blocked, hit.retryAfterSeconds);
      }
    }
    if (blocked > 0) {
      http.getResponse<Response>().setHeader('Retry-After', String(blocked));
      throw new ProblemException('rateLimited', 'Muitas requisições. Aguarde e tente de novo.', {
        retryAfterSeconds: blocked,
      });
    }
    return true;
  }
}
