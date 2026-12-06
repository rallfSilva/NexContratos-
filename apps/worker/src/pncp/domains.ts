import {
  PNCP_DOMAIN_ENDPOINTS,
  type PncpApiDomain,
  type PncpClient,
  type PncpEnvironment,
} from '@nexmind/shared/pncp';
import type { Pool } from 'pg';
import { withoutTenant } from './db.js';

export interface DomainRefreshResult {
  environment: PncpEnvironment;
  updated: Record<string, number>;
  failed: Record<string, string>;
}

/**
 * Atualiza as tabelas de domínio públicas do PNCP de um ambiente. Valor que sumiu da API não é
 * apagado: fica inativo, para a validação acusar a correspondência desatualizada.
 */
export async function refreshDomains(
  pool: Pool,
  client: PncpClient,
  environment: PncpEnvironment,
): Promise<DomainRefreshResult> {
  const result: DomainRefreshResult = { environment, updated: {}, failed: {} };
  for (const domain of Object.keys(PNCP_DOMAIN_ENDPOINTS) as PncpApiDomain[]) {
    try {
      const values = await client.domain(environment, domain);
      if (values.length === 0) throw new Error('tabela vazia');
      await withoutTenant(pool, async (db) => {
        await db.query(
          `update contracts.pncp_domain_values set active = false, fetched_at = now()
           where environment = $1 and domain = $2 and source = 'api' and not (code = any($3::text[]))`,
          [environment, domain, values.map((v) => v.code)],
        );
        for (const v of values) {
          await db.query(
            `insert into contracts.pncp_domain_values (environment, domain, code, name, active, source, fetched_at)
             values ($1, $2, $3, $4, $5, 'api', now())
             on conflict (environment, domain, code)
             do update set name = excluded.name, active = excluded.active, fetched_at = now()`,
            [environment, domain, v.code, v.name.slice(0, 500), v.active],
          );
        }
      });
      result.updated[domain] = values.length;
    } catch (err) {
      result.failed[domain] = err instanceof Error ? err.message : String(err);
    }
  }
  return result;
}
