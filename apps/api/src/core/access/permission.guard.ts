import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ProblemException } from '../../common/problem/problem.exception';
import {
  ANY_MEMBER,
  IS_PUBLIC,
  NO_TENANT,
  REQUIRED_PERMISSIONS,
} from '../../common/policy/access-policy.decorators';
import type { PermissionScope } from '../auth/auth.types';
import { TenantDb } from '../tenancy/tenant-db.service';
import { AccessService } from './access.service';

/**
 * Verifica a permissão (modulo:recurso:acao) no servidor. Quarto guard da cadeia. Rotas sem
 * política declarada são negadas: esquecer um decorator nunca abre uma rota.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger(PermissionGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
    private readonly tenantDb: TenantDb,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(NO_TENANT, targets)) return true;

    const required = this.reflector.getAllAndOverride<string[] | undefined>(
      REQUIRED_PERMISSIONS,
      targets,
    );
    if (!required || required.length === 0) {
      if (this.reflector.getAllAndOverride<boolean>(ANY_MEMBER, targets)) return true;
      this.logger.error(
        `Rota sem política de acesso: ${context.getClass().name}.${context.getHandler().name}. Negada por padrão.`,
      );
      throw new ProblemException('forbidden');
    }

    const req = context.switchToHttp().getRequest<Request>();
    const tenant = req.tenant;
    if (!tenant) throw new ProblemException('tenantContextMissing');

    const scopes = await this.tenantDb.run(tenant, async (tx) => {
      const found: Record<string, PermissionScope> = {};
      for (const code of required) {
        const scope = await this.access.scopeFor(tx, tenant.membershipId, code);
        if (!scope) throw new ProblemException('permissionDenied', undefined, { permission: code });
        found[code] = scope;
      }
      return found;
    });
    req.scopes = scopes;
    return true;
  }
}
