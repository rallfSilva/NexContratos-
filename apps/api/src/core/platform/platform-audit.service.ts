import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { PlatformClient } from './platform-db.service';

export interface PlatformAuditEntry {
  /** Órgão afetado: a ação também entra na trilha dele, com `actor_type = 'platform'`. */
  tenantId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
}

const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));

/**
 * Trilha da equipe NexMind. Grava NA MESMA transação da mudança (se um falha, os dois falham).
 * Sequência e hashes são calculados pelo banco (`core.platform_audit_record`).
 */
@Injectable()
export class PlatformAuditService {
  async record(client: PlatformClient, req: Request, entry: PlatformAuditEntry): Promise<void> {
    if (!req.platformUser) throw new Error('auditoria da plataforma sem membro da equipe');
    await client.query(
      `select core.platform_audit_record($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9::inet, $10, $11)`,
      [
        req.platformUser.id,
        entry.tenantId ?? null,
        entry.action,
        entry.entityType,
        entry.entityId ?? null,
        json(entry.before),
        json(entry.after),
        entry.reason ?? null,
        req.ip ?? null,
        req.headers['user-agent']?.slice(0, 500) ?? null,
        typeof req.id === 'string' ? req.id : null,
      ],
    );
  }
}
