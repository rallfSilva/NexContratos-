import {
  HttpFailure,
  PncpAuthError,
  type PncpClient,
  PncpCredentialMissing,
  type PncpEnvironment,
} from '@nexmind/shared/pncp';
import type { Pool } from 'pg';
import { createInAppNotification } from '../in-app.js';
import { withTenant } from './db.js';

type CheckResult =
  | 'ok'
  | 'falha'
  | 'pendente_credencial'
  | 'credencial_invalida'
  | 'nao_autorizado'
  | 'indisponivel';

interface Outcome {
  result: CheckResult;
  apiOk: boolean;
  loginOk: boolean | null;
  authorizedOk: boolean | null;
  authorized: Record<string, boolean>;
  message: string;
  httpStatus: number | null;
}

/** Situação da conexão depois do teste. */
function connectionStatus(env: PncpEnvironment, result: CheckResult): string {
  switch (result) {
    case 'ok':
      return env === 'producao' ? 'operacional' : 'em_homologacao';
    case 'pendente_credencial':
      return 'pendente_credencial';
    case 'credencial_invalida':
      return 'credencial_invalida';
    case 'indisponivel':
      return 'indisponivel';
    default:
      return 'atencao';
  }
}

/**
 * Teste de conexão em três níveis. (1) A API respondeu (tabela pública de modalidades). (2) O
 * login da plataforma funcionou. (3) Os CNPJs que o órgão autorizou estão entre os entes
 * autorizados do usuário da plataforma. Só o terceiro libera publicação.
 */
export async function runHealthCheck(
  pool: Pool,
  client: PncpClient,
  job: { tenantId: string; checkId: string },
  now: () => Date = () => new Date(),
): Promise<Outcome & { status: string }> {
  const loaded = await withTenant(pool, job.tenantId, null, async (db) => {
    const { rows } = await db.query<{
      environment: PncpEnvironment;
      status: string;
      requested_by: string | null;
    }>(
      `select environment, status, requested_by from core.integration_health_checks where id = $1 for update`,
      [job.checkId],
    );
    const { rows: orgs } = await db.query<{ cnpj: string }>(
      `select o.cnpj from contracts.pncp_authorizations a
       join core.organizations o on o.tenant_id = a.tenant_id and o.id = a.organization_id
       where a.revoked_at is null order by o.cnpj`,
    );
    return {
      check: rows[0],
      cnpjs: orgs.map((o) => o.cnpj),
      requestedBy: rows[0]?.requested_by ?? null,
    };
  });
  if (!loaded.check || loaded.check.status !== 'pendente') {
    return {
      result: 'falha',
      apiOk: false,
      loginOk: null,
      authorizedOk: null,
      authorized: {},
      message: 'teste já concluído',
      httpStatus: null,
      status: 'ignorado',
    };
  }
  const env = loaded.check.environment;
  const started = Date.now();
  const outcome = await probe(client, env, loaded.cnpjs);
  const durationMs = Date.now() - started;
  const status = connectionStatus(env, outcome.result);

  await withTenant(pool, job.tenantId, null, async (db) => {
    await db.query(
      `update core.integration_health_checks
       set status = 'concluido', api_ok = $2, login_ok = $3, authorized_ok = $4, authorized_cnpjs = $5,
           result = $6, message = $7, http_status = $8, duration_ms = $9, finished_at = $10
       where id = $1`,
      [
        job.checkId,
        outcome.apiOk,
        outcome.loginOk,
        outcome.authorizedOk,
        JSON.stringify(outcome.authorized),
        outcome.result,
        outcome.message,
        outcome.httpStatus,
        durationMs,
        now(),
      ],
    );
    const ok = outcome.result === 'ok';
    await db.query(
      `update core.integration_connections
       set status = case when active then $2 else 'desativado' end,
           last_check_at = $3, last_check_status = $4,
           last_success_at = case when $5 then $3 else last_success_at end,
           last_failure_at = case when $5 then last_failure_at else $3 end,
           consecutive_failures = case when $5 then 0 else consecutive_failures + 1 end
       where connector = 'pncp' and environment = $1`,
      [env, status, now(), outcome.result, ok],
    );
    const verified = Object.entries(outcome.authorized)
      .filter(([, yes]) => yes)
      .map(([cnpj]) => cnpj);
    if (verified.length) {
      const column = env === 'producao' ? 'verified_producao_at' : 'verified_treinamento_at';
      await db.query(
        `update contracts.pncp_authorizations a set ${column} = $2
         from core.organizations o
         where o.tenant_id = a.tenant_id and o.id = a.organization_id
           and a.revoked_at is null and o.cnpj = any($1::text[])`,
        [verified, now()],
      );
    }
  });
  if (loaded.requestedBy) {
    await createInAppNotification(pool, {
      tenantId: job.tenantId,
      userId: loaded.requestedBy,
      type: 'sistema.pncp_teste_conexao',
      title:
        outcome.result === 'ok' ? 'Conexão com o PNCP confirmada' : 'Teste de conexão com o PNCP',
      body: outcome.message,
      href: '/integracoes/pncp',
    }).catch(() => undefined);
  }
  return { ...outcome, status };
}

export async function probe(
  client: PncpClient,
  env: PncpEnvironment,
  cnpjs: string[],
): Promise<Outcome> {
  const base = { authorized: {} as Record<string, boolean>, httpStatus: null as number | null };
  try {
    const res = await client.publicGet(env, '/v1/modalidades');
    base.httpStatus = res.status;
    if (res.status >= 500) {
      return {
        ...base,
        result: 'indisponivel',
        apiOk: false,
        loginOk: null,
        authorizedOk: null,
        message: `a API do PNCP respondeu HTTP ${res.status}`,
      };
    }
  } catch (err) {
    const message = err instanceof HttpFailure ? err.message : String(err);
    return {
      ...base,
      result: 'indisponivel',
      apiOk: false,
      loginOk: null,
      authorizedOk: null,
      message: `PNCP inacessível: ${message}`,
    };
  }
  if (!client.hasCredential(env)) {
    return {
      ...base,
      result: 'pendente_credencial',
      apiOk: true,
      loginOk: null,
      authorizedOk: null,
      message:
        'A API do PNCP respondeu, mas a credencial da plataforma ainda não foi configurada para este ambiente.',
    };
  }
  try {
    await client.login(env, true);
  } catch (err) {
    if (err instanceof PncpCredentialMissing) {
      return {
        ...base,
        result: 'pendente_credencial',
        apiOk: true,
        loginOk: null,
        authorizedOk: null,
        message: err.message,
      };
    }
    if (err instanceof PncpAuthError) {
      return {
        ...base,
        result: 'credencial_invalida',
        apiOk: true,
        loginOk: false,
        authorizedOk: null,
        httpStatus: err.status,
        message: err.message,
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      ...base,
      result: 'indisponivel',
      apiOk: true,
      loginOk: null,
      authorizedOk: null,
      message: `login sem resposta: ${message}`,
    };
  }
  if (cnpjs.length === 0) {
    return {
      ...base,
      result: 'nao_autorizado',
      apiOk: true,
      loginOk: true,
      authorizedOk: false,
      message: 'Login confirmado. Cadastre a autorização de ao menos uma entidade para publicar.',
    };
  }
  try {
    const user = await client.currentUser(env);
    const entes = new Set(user.entesAutorizados.map((e) => e.cnpj));
    const authorized = Object.fromEntries(cnpjs.map((c) => [c, entes.has(c)]));
    const missing = cnpjs.filter((c) => !entes.has(c));
    return {
      ...base,
      authorized,
      result: missing.length ? 'nao_autorizado' : 'ok',
      apiOk: true,
      loginOk: true,
      authorizedOk: missing.length === 0,
      message: missing.length
        ? `Login confirmado, mas ${missing.length} CNPJ ainda não está entre os entes autorizados da plataforma no PNCP: ${missing.join(', ')}.`
        : 'API, login da plataforma e entes autorizados confirmados.',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ...base,
      result: 'falha',
      apiOk: true,
      loginOk: true,
      authorizedOk: null,
      message: `não foi possível conferir os entes autorizados: ${message}`,
    };
  }
}
