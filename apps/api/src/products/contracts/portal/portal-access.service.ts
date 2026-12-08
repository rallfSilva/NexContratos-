import { Injectable } from '@nestjs/common';
import { type Transaction, sql } from '@nexmind/database';
import type { Request } from 'express';
import { ProblemException } from '../../../common/problem/problem.exception';
import { AccessLogService } from '../../../core/audit/access-log.service';
import type { PortalProfile } from '@nexmind/contracts';

/**
 * Acesso da pessoa externa a um contrato: sempre pela função única do banco
 * (`contracts.portal_can_access`), além do RLS do órgão. Inexistente e não concedido dão o mesmo
 * 404, e a tentativa negada fica no log de acesso com conta, rota e recurso.
 */
@Injectable()
export class PortalAccess {
  constructor(private readonly accessLogs: AccessLogService) {}

  async contractOr404(
    tx: Transaction,
    req: Request,
    contractId: string,
  ): Promise<{ profile: PortalProfile }> {
    const portal = req.portal;
    if (!portal) throw new ProblemException('forbidden');
    const { rows } = await tx.execute<{ profile: PortalProfile }>(sql`
      select g.profile from contracts.portal_contract_grants g
      where g.account_id = ${portal.accountId} and g.contract_id = ${contractId}
        and g.revoked_at is null
        and contracts.portal_can_access(${portal.accountId}, ${contractId})`);
    const hit = rows[0];
    if (!hit) {
      await this.accessLogs.record({
        event: 'access_denied',
        tenantId: portal.tenantId,
        portalAccountId: portal.accountId,
        details: {
          route: `${req.method} ${req.route?.path ?? req.path}`,
          resource: `contract:${contractId}`,
          reason: 'sem_concessao',
        },
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        correlationId: typeof req.id === 'string' ? req.id : undefined,
      });
      throw new ProblemException('notFound', 'Contrato não encontrado.');
    }
    return hit;
  }
}
