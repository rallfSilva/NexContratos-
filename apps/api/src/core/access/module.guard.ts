import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { sql } from '@nexmind/database';
import { ProblemException } from '../../common/problem/problem.exception';
import {
  IS_PUBLIC,
  NO_TENANT,
  REQUIRED_MODULE,
} from '../../common/policy/access-policy.decorators';
import { TenantDb } from '../tenancy/tenant-db.service';

/** Bloqueia rotas de módulos que não estão ativos no plano do órgão. Terceiro guard da cadeia. */
@Injectable()
export class ModuleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tenantDb: TenantDb,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(NO_TENANT, targets)) return true;

    const moduleCode = this.reflector.getAllAndOverride<string | undefined>(
      REQUIRED_MODULE,
      targets,
    );
    if (!moduleCode) return true;

    const tenant = context.switchToHttp().getRequest<Request>().tenant;
    if (!tenant) throw new ProblemException('tenantContextMissing');

    const enabled = await this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ ok: boolean }>(
        sql`select core.module_enabled(${moduleCode}) as ok`,
      );
      return rows[0]?.ok === true;
    });
    if (!enabled) throw new ProblemException('moduleNotEnabled', undefined, { module: moduleCode });
    return true;
  }
}
