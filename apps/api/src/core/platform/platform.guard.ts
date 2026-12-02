import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PLATFORM } from '../../common/policy/access-policy.decorators';
import { ProblemException } from '../../common/problem/problem.exception';
import type { PlatformIdentity } from '../auth/auth.types';
import { PlatformDb } from './platform-db.service';

/** Em rotas `@Platform()`, só deixa passar quem está ativo na equipe NexMind. */
@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly platformDb: PlatformDb,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (!this.reflector.getAllAndOverride<boolean>(IS_PLATFORM, targets)) return true;

    const req = context.switchToHttp().getRequest<Request>();
    if (!req.auth) throw new ProblemException('unauthenticated');

    const rows = await this.platformDb.query<{
      id: string;
      email: string;
      full_name: string;
      role: PlatformIdentity['role'];
    }>(
      `select id, email, full_name, role from core.platform_users
       where keycloak_subject = $1 and is_active`,
      [req.auth.subject],
    );
    const user = rows[0];
    if (!user) throw new ProblemException('forbidden');
    req.platformUser = {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
    };
    return true;
  }
}
