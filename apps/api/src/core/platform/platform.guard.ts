import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import {
  IS_PLATFORM,
  PLATFORM_PERMISSIONS_KEY,
} from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PlatformDb } from './platform-db.service';
import {
  PLATFORM_ROLE_PERMISSIONS,
  type PlatformPermission,
  type PlatformRole,
} from './platform-permissions';

/**
 * Em rotas `@Platform()`: só membro ativo da equipe NexMind, com segundo fator quando exigido,
 * dentro do limite de requisições e com as permissões declaradas na rota.
 */
@Injectable()
export class PlatformGuard implements CanActivate {
  private readonly logger = new Logger(PlatformGuard.name);
  private readonly mfaRequired: boolean;
  private readonly perMinute: number;
  /** Janela fixa por membro (em memória: por instância da API, documentado). */
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly reflector: Reflector,
    private readonly platformDb: PlatformDb,
    @Inject(ENV) env: Env,
  ) {
    this.mfaRequired = env.PLATFORM_MFA_REQUIRED ?? env.NODE_ENV === 'production';
    this.perMinute = env.PLATFORM_RATE_LIMIT_PER_MINUTE;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (!this.reflector.getAllAndOverride<boolean>(IS_PLATFORM, targets)) return true;

    const req = context.switchToHttp().getRequest<Request>();
    if (!req.auth) throw new ProblemException('unauthenticated');

    const rows = await this.platformDb.query<{
      id: string;
      email: string;
      full_name: string;
      role: PlatformRole;
    }>(
      `select id, email, full_name, role from core.platform_users
       where keycloak_subject = $1 and is_active`,
      [req.auth.subject],
    );
    const user = rows[0];
    if (!user) throw new ProblemException('forbidden');

    if (this.mfaRequired && !req.auth.amr.includes('otp')) {
      throw new ProblemException(
        'mfaRequired',
        'A equipe NexMind entra no painel com verificação em duas etapas.',
      );
    }
    this.rateLimit(user.id);

    const permissions = PLATFORM_ROLE_PERMISSIONS[user.role] ?? [];
    req.platformUser = {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      permissions,
    };

    const required = this.reflector.getAllAndOverride<PlatformPermission[] | undefined>(
      PLATFORM_PERMISSIONS_KEY,
      targets,
    );
    if (!required) {
      this.logger.error(
        `Rota da plataforma sem permissão declarada: ${context.getClass().name}.${context.getHandler().name}. Negada por padrão.`,
      );
      throw new ProblemException('forbidden');
    }
    const missing = required.filter((p) => !permissions.includes(p));
    if (missing.length > 0) {
      throw new ProblemException('permissionDenied', undefined, { missing });
    }
    return true;
  }

  private rateLimit(userId: string): void {
    const now = Date.now();
    const current = this.windows.get(userId);
    if (!current || now - current.start >= 60_000) {
      this.windows.set(userId, { start: now, count: 1 });
      if (this.windows.size > 5_000) this.windows.clear();
      return;
    }
    current.count += 1;
    if (current.count > this.perMinute) {
      throw new ProblemException('rateLimited', 'Muitas requisições. Aguarde um minuto.', {
        retryAfterSeconds: Math.ceil((current.start + 60_000 - now) / 1000),
      });
    }
  }
}
