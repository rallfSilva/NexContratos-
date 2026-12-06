import { PNCP_ENVIRONMENT_KEYS, PncpClient, type PncpEnvironment } from '@nexmind/shared/pncp';
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import type { Env } from '../env.js';
import { refreshDomains } from './domains.js';
import { runHealthCheck } from './health.js';

/** Agendador das tarefas periódicas do PNCP (um só, mesmo com várias réplicas). */
export const PNCP_SCHEDULER = 'contracts-pncp-periodic';
export const PNCP_TICK = 'contracts.pncp.tick';
/** Conferência dos envios com resultado incerto (a cada 10 minutos). */
export const PNCP_RECONCILE_SCHEDULER = 'contracts-pncp-reconcile';
export const PNCP_RECONCILE = 'contracts.pncp.reconcile';

export const PNCP_EVENTS = {
  healthCheck: 'contracts.pncp.health_check_requested',
  domainsRefresh: 'contracts.pncp.domains_refresh_requested',
  operationAuthorized: 'contracts.pncp.operation_authorized',
} as const;

/** Cliente do PNCP do worker, com a credencial da plataforma lida do ambiente. */
export function createPncpClient(env: Env): PncpClient {
  return new PncpClient({
    timeoutMs: env.PNCP_TIMEOUT_MS,
    ratePerSecond: env.PNCP_RATE_PER_SECOND,
    credentials: (environment: PncpEnvironment) => {
      const login =
        environment === 'producao' ? env.PNCP_PRODUCAO_LOGIN : env.PNCP_TREINAMENTO_LOGIN;
      const password =
        environment === 'producao' ? env.PNCP_PRODUCAO_PASSWORD : env.PNCP_TREINAMENTO_PASSWORD;
      return login && password ? { login, password } : null;
    },
  });
}

export interface PncpJobDeps {
  pool: Pool;
  client: PncpClient;
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  /** Processa uma operação autorizada (entrega 5); ausente, a operação fica na fila. */
  processOperation?: (job: { tenantId: string; operationId: string }) => Promise<unknown>;
  /** Tarefa periódica: conferência dos envios incertos. */
  reconcile?: () => Promise<unknown>;
}

export interface PncpJobData {
  tenantId: string;
  payload: Record<string, unknown>;
}

/** Despacha um job da fila `integrations`. Devolve `false` quando o job não é do PNCP. */
export async function handlePncpJob(
  deps: PncpJobDeps,
  name: string,
  data: PncpJobData,
): Promise<boolean> {
  switch (name) {
    case PNCP_EVENTS.healthCheck: {
      const checkId = data.payload.checkId;
      if (typeof checkId !== 'string') throw new Error('evento sem checkId');
      const out = await runHealthCheck(deps.pool, deps.client, {
        tenantId: data.tenantId,
        checkId,
      });
      deps.logger.info(
        { tenantId: data.tenantId, checkId, result: out.result },
        'teste de conexão com o PNCP',
      );
      return true;
    }
    case PNCP_EVENTS.domainsRefresh: {
      const requested = data.payload.environment;
      const envs = PNCP_ENVIRONMENT_KEYS.filter((e) => !requested || e === requested);
      for (const environment of envs) {
        const out = await refreshDomains(deps.pool, deps.client, environment);
        deps.logger.info(out, 'tabelas de domínio do PNCP atualizadas');
      }
      return true;
    }
    case PNCP_EVENTS.operationAuthorized: {
      const operationId = data.payload.operationId;
      if (typeof operationId !== 'string') throw new Error('evento sem operationId');
      if (!deps.processOperation) {
        deps.logger.warn({ operationId }, 'envio ao PNCP ainda não disponível neste worker');
        return true;
      }
      await deps.processOperation({ tenantId: data.tenantId, operationId });
      return true;
    }
    case PNCP_TICK: {
      for (const environment of PNCP_ENVIRONMENT_KEYS) {
        const out = await refreshDomains(deps.pool, deps.client, environment);
        if (Object.keys(out.failed).length) deps.logger.warn(out, 'domínios do PNCP com falha');
      }
      await deps.reconcile?.();
      return true;
    }
    case PNCP_RECONCILE: {
      const done = await deps.reconcile?.();
      if (done) deps.logger.info({ done }, 'envios incertos ao PNCP conferidos');
      return true;
    }
    default:
      return false;
  }
}
