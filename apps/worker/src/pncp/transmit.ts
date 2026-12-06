import { createHash } from 'node:crypto';
import {
  HttpFailure,
  type HttpResponse,
  PncpAuthError,
  type PncpClient,
  PncpCredentialMissing,
  type PncpEnvironment,
  canonicalJson,
  latin1Header,
  parsePncpLocation,
  pncpContractControlNumber,
  pncpErrorMessage,
  pncpPortalUrl,
  summarize,
} from '@nexmind/shared/pncp';
import type { Pool, PoolClient } from 'pg';
import { createInAppNotification } from '../in-app.js';
import { withTenant } from './db.js';

/** Requisição gravada na preparação (mesmo formato da API). */
export interface PncpRequestPlan {
  method: 'POST' | 'PUT' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
  jsonPart?: string;
  file?: {
    fileId: string;
    title: string;
    typeCode: string | null;
    sha256: string | null;
    field: 'arquivo' | 'documento';
    mode: 'inline' | 'after';
  };
  reconcile?: {
    by: 'contratos_da_contratacao' | 'filhos';
    path: string;
    match: Record<string, unknown>;
  };
}

export interface TransmitDeps {
  pool: Pool;
  client: PncpClient;
  /** Conteúdo do arquivo guardado (S3/MinIO). */
  getObject: (bucket: string, key: string) => Promise<Buffer>;
  now?: () => Date;
}

interface OperationRow {
  id: string;
  tenant_id: string;
  environment: PncpEnvironment;
  kind: 'incluir' | 'retificar' | 'excluir';
  record_type: string;
  entity_key: string;
  organization_id: string;
  contract_id: string | null;
  instrument_id: string | null;
  contract_document_id: string | null;
  invoice_id: string | null;
  price_registration_id: string | null;
  record_id: string | null;
  status: string;
  payload: PncpRequestPlan | null;
  payload_hash: string | null;
  justification: string | null;
  prepared_by: string;
  authorized_by: string | null;
}

type Outcome =
  | { status: 'publicada'; message: string; httpStatus: number | null; recordId: string | null }
  | { status: 'rejeitada' | 'falha' | 'incerta'; message: string; httpStatus: number | null };

const sha = (plan: unknown) => createHash('sha256').update(canonicalJson(plan)).digest('hex');
const lastNumber = (location: string | null | undefined): number | null => {
  const m = /\/(\d+)\/?$/.exec((location ?? '').split('?')[0]!);
  return m ? Number(m[1]) : null;
};
const pathOf = (location: string) =>
  location.replace(/^https?:\/\/[^/]+/, '').replace(/^\/api\/pncp/, '');

/**
 * Envia ao PNCP uma operação autorizada. Regras que evitam publicar duas vezes:
 * - só sai de `autorizada` (trava a linha e passa para `enviando` antes de chamar);
 * - o conteúdo precisa ter o mesmo hash que foi autorizado;
 * - falha antes do envio vira `falha` (nada chegou); tempo esgotado ou erro 5xx depois do envio
 *   vira `incerta` e só a reconciliação (consulta) decide, nunca um reenvio automático.
 */
export async function processOperation(
  deps: TransmitDeps,
  job: { tenantId: string; operationId: string },
): Promise<Outcome | null> {
  const now = deps.now ?? (() => new Date());
  const op = await withTenant(deps.pool, job.tenantId, null, async (db) => {
    const { rows } = await db.query<OperationRow>(
      'select * from contracts.pncp_operations where id = $1 for update',
      [job.operationId],
    );
    const row = rows[0];
    if (!row || row.status !== 'autorizada') return null;
    if (!row.payload || sha(row.payload) !== row.payload_hash) {
      await finish(
        db,
        row.id,
        {
          status: 'falha',
          message: 'conteúdo diferente do autorizado; prepare de novo',
          httpStatus: null,
        },
        now(),
      );
      return null;
    }
    await db.query(
      `update contracts.pncp_operations set status = 'enviando', sent_at = $2,
         attempts = attempts + 1, version = version + 1 where id = $1`,
      [row.id, now()],
    );
    return row;
  });
  if (!op) return null;

  const plan = op.payload!;
  const started = now();
  let outcome: Outcome;
  let location: string | null = null;
  let response: HttpResponse | null = null;
  let error: string | null = null;
  try {
    const file =
      plan.file?.mode === 'inline' ? await loadFile(deps, op.tenant_id, plan.file.fileId) : null;
    const body = buildRequest(plan, file);
    const res = await deps.client.call(op.environment, plan.method, plan.path, body);
    response = res.response;
    location = response.headers['location'] ?? null;
    outcome = classify(response, op.kind);
  } catch (err) {
    outcome = failureOutcome(err);
    error = err instanceof Error ? err.message : String(err);
  }

  await withTenant(deps.pool, op.tenant_id, null, async (db) => {
    await attempt(db, op, 'envio', outcome, response, error, started, now(), plan);
  });

  if (outcome.status === 'publicada') {
    outcome = await applySuccess(deps, op, plan, location, outcome, now);
  } else if (outcome.status === 'incerta' && plan.reconcile) {
    // Conferência imediata: só aproveita se achou. "Não achou" logo após o envio não basta para
    // liberar novo envio; a tarefa periódica confere de novo depois de alguns minutos.
    const found = await reconcile(deps, op, plan, now);
    if (found?.status === 'publicada') outcome = found;
  }

  await withTenant(deps.pool, op.tenant_id, null, async (db) => {
    await finish(db, op.id, outcome, now());
  });
  await notify(deps.pool, op, outcome);
  return outcome;
}

/** Classifica a resposta do PNCP. */
function classify(res: HttpResponse, kind: OperationRow['kind']): Outcome {
  if (res.status >= 200 && res.status < 300) {
    return {
      status: 'publicada',
      message: 'concluído no PNCP',
      httpStatus: res.status,
      recordId: null,
    };
  }
  if (res.status >= 500 || res.status === 429) {
    // O PNCP pode ter gravado antes de falhar: inclusão fica incerta até a conferência.
    return {
      status: kind === 'incluir' ? 'incerta' : 'falha',
      message: `o PNCP respondeu HTTP ${res.status}: ${pncpErrorMessage(res)}`,
      httpStatus: res.status,
    };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      status: 'falha',
      message: `acesso recusado pelo PNCP (HTTP ${res.status}): ${pncpErrorMessage(res)}`,
      httpStatus: res.status,
    };
  }
  return { status: 'rejeitada', message: pncpErrorMessage(res), httpStatus: res.status };
}

function failureOutcome(err: unknown): Outcome {
  if (err instanceof PncpCredentialMissing) {
    return {
      status: 'falha',
      message: 'pendente de credencial: a credencial do PNCP não está configurada neste ambiente',
      httpStatus: null,
    };
  }
  if (err instanceof PncpAuthError) {
    return {
      status: 'falha',
      message: `login no PNCP recusado: ${err.message}`,
      httpStatus: err.status,
    };
  }
  if (err instanceof HttpFailure && err.phase === 'before_send') {
    return { status: 'falha', message: `não foi enviado: ${err.message}`, httpStatus: null };
  }
  if (err instanceof HttpFailure) {
    return {
      status: 'incerta',
      message: `sem resposta depois do envio: ${err.message}`,
      httpStatus: null,
    };
  }
  return {
    status: 'falha',
    message: err instanceof Error ? err.message : String(err),
    httpStatus: null,
  };
}

function buildRequest(
  plan: PncpRequestPlan,
  file: { name: string; mime: string; data: Buffer } | null,
): { json?: unknown; form?: FormData; headers?: Record<string, string> } {
  const headers: Record<string, string> = {};
  if (plan.file && plan.file.mode === 'inline') {
    headers['Titulo-Documento'] = latin1Header(plan.file.title, 50);
    if (plan.file.typeCode) headers['Tipo-Documento-Id'] = plan.file.typeCode;
  }
  if (plan.file?.mode === 'inline' && file) {
    const form = new FormData();
    if (plan.jsonPart && plan.body) {
      form.append(
        plan.jsonPart,
        new Blob([JSON.stringify(plan.body)], { type: 'application/json' }),
      );
    }
    form.append(
      plan.file.field,
      new Blob([new Uint8Array(file.data)], { type: file.mime }),
      file.name,
    );
    return { form, headers };
  }
  return { ...(plan.body ? { json: plan.body } : {}), headers };
}

async function loadFile(deps: TransmitDeps, tenantId: string, fileId: string) {
  const meta = await withTenant(deps.pool, tenantId, null, async (db) => {
    const { rows } = await db.query<{
      bucket: string;
      object_key: string;
      original_name: string;
      mime_type: string;
      sha256: string | null;
      status: string;
    }>(
      'select bucket, object_key, original_name, mime_type, sha256, status from core.files where id = $1',
      [fileId],
    );
    return rows[0];
  });
  if (!meta || meta.status !== 'stored') throw new Error('arquivo indisponível ou não verificado');
  const data = await deps.getObject(meta.bucket, meta.object_key);
  if (meta.sha256 && createHash('sha256').update(data).digest('hex') !== meta.sha256) {
    throw new Error('o arquivo guardado não confere com o registrado (hash)');
  }
  return { name: meta.original_name, mime: meta.mime_type, data };
}

/** Grava o registro publicado (ou retificado, ou excluído) e atualiza o cadastro local. */
async function applySuccess(
  deps: TransmitDeps,
  op: OperationRow,
  plan: PncpRequestPlan,
  location: string | null,
  outcome: Extract<Outcome, { status: 'publicada' }>,
  now: () => Date,
): Promise<Outcome> {
  if (op.kind !== 'incluir') {
    await withTenant(deps.pool, op.tenant_id, null, async (db) => {
      if (op.kind === 'excluir') {
        await db.query(
          `update contracts.pncp_records set status = 'excluido', removed_at = $2, removed_reason = $3
           where id = $1`,
          [op.record_id, now(), op.justification],
        );
        if (op.record_type === 'contrato') {
          await db.query(
            `update contracts.contracts set pncp_control_number = null, pncp_url = null where id = $1`,
            [op.contract_id],
          );
        }
      } else {
        await db.query(
          `update contracts.pncp_records set last_checked_at = $2, divergent = false, divergence = null
           where id = $1`,
          [op.record_id, now()],
        );
      }
      if (op.contract_id) {
        await timeline(
          db,
          op,
          `${op.kind === 'excluir' ? 'Exclusão' : 'Retificação'} no PNCP: ${label(op.record_type)}`,
        );
      }
    });
    return { ...outcome, recordId: op.record_id };
  }

  const loc = parsePncpLocation(location);
  const childSeq = lastNumber(location);
  const parent = await withTenant(deps.pool, op.tenant_id, null, (db) => parentRecord(db, op));
  const top = op.record_type === 'contrato' || op.record_type === 'ata';
  const cnpj = loc?.cnpj ?? parent?.cnpj ?? null;
  const year = loc?.year ?? parent?.year ?? null;
  const sequence = loc?.sequence ?? parent?.sequence ?? null;
  if (
    !location ||
    !cnpj ||
    !year ||
    !sequence ||
    (!top && !childSeq) ||
    (op.record_type === 'ata' && !loc?.child)
  ) {
    // Gravou (2xx) mas sem endereço legível: a reconciliação decide.
    return {
      status: 'incerta',
      message: `o PNCP aceitou (HTTP ${outcome.httpStatus}), mas não devolveu o endereço do registro (Location)`,
      httpStatus: outcome.httpStatus,
    };
  }
  const env = op.environment;
  const controlNumber =
    op.record_type === 'contrato'
      ? pncpContractControlNumber(cnpj, year, sequence)
      : op.record_type === 'ata'
        ? `${cnpj}-1-${String(sequence).padStart(6, '0')}/${year}-${String(loc!.child!.sequence).padStart(6, '0')}`
        : null;
  const url =
    op.record_type === 'contrato'
      ? pncpPortalUrl(env, 'contratos', cnpj, year, sequence)
      : op.record_type === 'ata'
        ? `${pncpPortalUrl(env, 'atas', cnpj, year, sequence)}/${loc!.child!.sequence}`
        : null;

  const recordId = await withTenant(deps.pool, op.tenant_id, null, async (db) => {
    const id = await insertRecord(db, op, {
      environment: env,
      recordType: op.record_type,
      entityKey: op.entity_key,
      parentId: parent?.id ?? null,
      cnpj,
      year,
      sequence,
      childSequence:
        top && op.record_type !== 'ata'
          ? null
          : op.record_type === 'ata'
            ? loc!.child!.sequence
            : childSeq,
      controlNumber,
      url,
      contractDocumentId: op.contract_document_id,
      now: now(),
    });
    const today = now().toISOString().slice(0, 10);
    if (op.record_type === 'contrato') {
      await db.query(
        `update contracts.contracts set pncp_control_number = $2, pncp_url = $3,
           published_on = coalesce(published_on, $4::date) where id = $1`,
        [op.contract_id, controlNumber, url, today],
      );
    }
    if (op.record_type === 'termo') {
      // Divulgação no PNCP (art. 94): registra a publicação e encerra o alerta de prazo.
      await db.query(
        `update contracts.contract_instruments set published_on = coalesce(published_on, $2::date),
           publication_reference = coalesce(publication_reference, $3)
         where id = $1`,
        [
          op.instrument_id,
          today,
          `PNCP: termo ${childSeq} do contrato ${cnpj}-2-${String(sequence).padStart(6, '0')}/${year}`,
        ],
      );
    }
    if (op.record_type === 'ata') {
      await db.query(
        `update contracts.price_registrations set pncp_control_number = $2, pncp_url = $3,
           pncp_published_on = coalesce(pncp_published_on, $4::date) where id = $1`,
        [op.price_registration_id, controlNumber, url, now().toISOString().slice(0, 10)],
      );
    }
    if (op.contract_id) {
      await timeline(
        db,
        op,
        `Publicado no PNCP: ${label(op.record_type)}${controlNumber ? ` (${controlNumber})` : ''}`,
        { controlNumber, url },
      );
    }
    return id;
  });

  // Contrato e termo: o arquivo vai depois, em <Location>/arquivos.
  if (plan.file?.mode === 'after') {
    const started = now();
    let res: HttpResponse | null = null;
    let fileOutcome: Outcome;
    let err: string | null = null;
    try {
      const file = await loadFile(deps, op.tenant_id, plan.file.fileId);
      const form = new FormData();
      form.append('arquivo', new Blob([new Uint8Array(file.data)], { type: file.mime }), file.name);
      const call = await deps.client.call(env, 'POST', `${pathOf(location)}/arquivos`, {
        form,
        headers: {
          'Titulo-Documento': latin1Header(plan.file.title, 50),
          ...(plan.file.typeCode ? { 'Tipo-Documento-Id': plan.file.typeCode } : {}),
        },
      });
      res = call.response;
      fileOutcome = classify(res, 'incluir');
      if (fileOutcome.status === 'publicada') {
        const docLocation = res.headers['location'] ?? null;
        const docSeq = lastNumber(docLocation);
        const documentId = await withTenant(deps.pool, op.tenant_id, null, async (db) => {
          const { rows } = await db.query<{ id: string }>(
            `select id from contracts.contract_documents where file_id = $1 and contract_id = $2 limit 1`,
            [plan.file!.fileId, op.contract_id],
          );
          return rows[0]?.id ?? null;
        });
        if (docSeq && documentId) {
          await withTenant(deps.pool, op.tenant_id, null, (db) =>
            insertRecord(db, op, {
              environment: env,
              recordType: op.record_type === 'termo' ? 'documento_termo' : 'documento_contrato',
              entityKey: `${op.record_type === 'termo' ? 'documento_termo' : 'documento_contrato'}:${documentId}`,
              parentId: recordId,
              cnpj,
              year,
              sequence,
              childSequence: docSeq,
              controlNumber: null,
              url: null,
              contractDocumentId: documentId,
              now: now(),
            }),
          );
        }
      }
    } catch (e) {
      fileOutcome = failureOutcome(e);
      err = e instanceof Error ? e.message : String(e);
    }
    await withTenant(deps.pool, op.tenant_id, null, (db) =>
      attempt(db, op, 'arquivo', fileOutcome, res, err, started, now(), null),
    );
    if (fileOutcome.status !== 'publicada') {
      return {
        status: 'publicada',
        recordId,
        httpStatus: outcome.httpStatus,
        message: `publicado, mas o arquivo não foi aceito (${fileOutcome.message}); prepare a inclusão do documento`,
      };
    }
  }
  return { ...outcome, recordId };
}

async function parentRecord(db: PoolClient, op: OperationRow) {
  let key: string | null = null;
  if (op.record_type === 'documento_termo') key = `termo:${op.instrument_id}`;
  else if (op.record_type !== 'contrato' && op.record_type !== 'ata')
    key = `contrato:${op.contract_id}`;
  if (!key) return null;
  const { rows } = await db.query<{ id: string; cnpj: string; year: number; sequence: number }>(
    `select id, cnpj, year, sequence from contracts.pncp_records
     where environment = $1 and entity_key = $2 and status = 'ativo'`,
    [op.environment, key],
  );
  return rows[0] ?? null;
}

async function insertRecord(
  db: PoolClient,
  op: OperationRow,
  r: {
    environment: string;
    recordType: string;
    entityKey: string;
    parentId: string | null;
    cnpj: string;
    year: number;
    sequence: number;
    childSequence: number | null;
    controlNumber: string | null;
    url: string | null;
    contractDocumentId: string | null;
    now: Date;
  },
): Promise<string> {
  const isDoc = r.recordType === 'documento_contrato' || r.recordType === 'documento_termo';
  const { rows } = await db.query<{ id: string }>(
    `insert into contracts.pncp_records
       (tenant_id, environment, record_type, entity_key, organization_id, contract_id, instrument_id,
        contract_document_id, invoice_id, price_registration_id, parent_record_id, cnpj, year,
        sequence, child_sequence, control_number, url, published_at, last_checked_at, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $18, $19)
     returning id`,
    [
      op.tenant_id,
      r.environment,
      r.recordType,
      r.entityKey,
      op.organization_id,
      r.recordType === 'ata' ? null : op.contract_id,
      r.recordType === 'termo' || r.recordType === 'documento_termo' ? op.instrument_id : null,
      isDoc ? r.contractDocumentId : null,
      r.recordType === 'instrumento_cobranca' ? op.invoice_id : null,
      r.recordType === 'ata' ? op.price_registration_id : null,
      r.parentId,
      r.cnpj,
      r.year,
      r.sequence,
      r.childSequence,
      r.controlNumber,
      r.url,
      r.now,
      op.authorized_by,
    ],
  );
  return rows[0]!.id;
}

/**
 * Resultado incerto: procura no PNCP o registro com os dados enviados. Achou, vira publicada
 * (com o sequencial achado); não achou, vira `falha` (pode ser autorizada de novo). Sem forma de
 * conferir (documentos, notas), continua incerta para a pessoa conferir no portal.
 */
export async function reconcile(
  deps: TransmitDeps,
  op: OperationRow,
  plan: PncpRequestPlan,
  now: () => Date = () => new Date(),
): Promise<Outcome | null> {
  if (!plan.reconcile) return null;
  const started = now();
  let res: HttpResponse | null = null;
  let found: Record<string, unknown> | null = null;
  let error: string | null = null;
  try {
    res =
      plan.reconcile.by === 'contratos_da_contratacao'
        ? await deps.client.publicGet(op.environment, plan.reconcile.path)
        : (await deps.client.call(op.environment, 'GET', plan.reconcile.path)).response;
    if (res.status === 200) {
      const list = JSON.parse(res.text) as Record<string, unknown>[];
      const match = plan.reconcile.match;
      found =
        (Array.isArray(list) ? list : []).find((item) =>
          Object.entries(match).every(([k, v]) => {
            if (k === 'orgao') {
              const org = (item.orgaoEntidade as { cnpj?: string } | undefined)?.cnpj;
              return !org || String(org).toUpperCase() === String(v);
            }
            return String(item[k] ?? '').toUpperCase() === String(v).toUpperCase();
          }),
        ) ?? null;
    } else if (res.status === 404 || res.status === 204) {
      res = { ...res, status: 200, text: '[]' };
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const step: Outcome = found
    ? {
        status: 'publicada',
        message: 'encontrado no PNCP na conferência',
        httpStatus: res?.status ?? null,
        recordId: null,
      }
    : {
        status: 'incerta',
        message: error ?? 'não encontrado na conferência',
        httpStatus: res?.status ?? null,
      };
  await withTenant(deps.pool, op.tenant_id, null, (db) =>
    attempt(
      db,
      op,
      'reconciliacao',
      step,
      res,
      error,
      started,
      now(),
      null,
      found ? 'encontrado' : error ? 'falha' : 'nao_encontrado',
    ),
  );
  if (error || !res || res.status !== 200) return null;
  if (!found) {
    return {
      status: 'falha',
      message: 'conferido no PNCP: o registro não foi gravado; pode ser autorizado de novo',
      httpStatus: null,
    };
  }
  const seq = Number(
    found.sequencialContrato ??
      found.sequencialTermoContrato ??
      found.sequencialAta ??
      found.sequencial,
  );
  if (!Number.isInteger(seq) || seq <= 0) return null;
  const location =
    plan.reconcile.by === 'contratos_da_contratacao'
      ? `/v1/orgaos/${String((found.orgaoEntidade as { cnpj?: string } | undefined)?.cnpj ?? plan.reconcile.match.orgao).toUpperCase()}/contratos/${Number(found.anoContrato)}/${seq}`
      : `${plan.reconcile.path}/${seq}`;
  return applySuccess(
    deps,
    op,
    plan,
    location,
    {
      status: 'publicada',
      message: 'encontrado no PNCP na conferência',
      httpStatus: 200,
      recordId: null,
    },
    now,
  );
}

/** Operações incertas há mais de alguns minutos: tenta conferir de novo (tarefa periódica). */
export async function reconcilePending(deps: TransmitDeps, minAgeMinutes = 5): Promise<number> {
  const { rows: tenants } = await deps.pool.query<{ id: string }>(
    'select contracts.alert_tenants() as id',
  );
  const rows: { id: string; tenant_id: string }[] = [];
  for (const t of tenants) {
    const found = await withTenant(deps.pool, t.id, null, async (db) => {
      const { rows: ops } = await db.query<{ id: string }>(
        `select id from contracts.pncp_operations
         where status = 'incerta' and updated_at < now() - make_interval(mins => $1)
         order by updated_at limit 50`,
        [minAgeMinutes],
      );
      return ops;
    });
    rows.push(...found.map((o) => ({ id: o.id, tenant_id: t.id })));
  }
  let done = 0;
  for (const r of rows) {
    const out = await withTenant(deps.pool, r.tenant_id, null, async (db) => {
      const { rows: ops } = await db.query<OperationRow>(
        `select * from contracts.pncp_operations where id = $1 and status = 'incerta' for update`,
        [r.id],
      );
      return ops[0] ?? null;
    });
    if (!out?.payload) continue;
    const result = await reconcile(deps, out, out.payload, deps.now);
    if (result) {
      await withTenant(deps.pool, r.tenant_id, null, (db) => finish(db, r.id, result, new Date()));
      await notify(deps.pool, out, result);
      done += 1;
    }
  }
  return done;
}

async function finish(db: PoolClient, id: string, o: Outcome, at: Date): Promise<void> {
  const terminal = o.status === 'publicada' || o.status === 'rejeitada';
  await db.query(
    `update contracts.pncp_operations set status = $2, result_message = $3, http_status = $4,
       record_id = coalesce($5, record_id), finished_at = case when $6 then $7 else finished_at end,
       version = version + 1
     where id = $1`,
    [
      id,
      o.status,
      o.message.slice(0, 2000),
      o.httpStatus,
      'recordId' in o ? o.recordId : null,
      terminal,
      at,
    ],
  );
}

async function attempt(
  db: PoolClient,
  op: OperationRow,
  step: 'envio' | 'arquivo' | 'confirmacao' | 'reconciliacao',
  o: Outcome,
  res: HttpResponse | null,
  error: string | null,
  started: Date,
  finished: Date,
  plan: PncpRequestPlan | null,
  outcomeOverride?: string,
): Promise<void> {
  const outcome =
    outcomeOverride ??
    (o.status === 'publicada' ? 'sucesso' : o.status === 'rejeitada' ? 'rejeitada' : o.status);
  await db.query(
    `insert into contracts.pncp_operation_attempts
       (tenant_id, operation_id, step, outcome, http_status, duration_ms, request, response, error,
        started_at, finished_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      op.tenant_id,
      op.id,
      step,
      outcome,
      res?.status ?? null,
      res?.durationMs ?? finished.getTime() - started.getTime(),
      plan
        ? JSON.stringify(
            summarize({ method: plan.method, path: plan.path, body: plan.body ?? null }),
          )
        : null,
      res
        ? JSON.stringify(
            summarize({
              status: res.status,
              location: res.headers['location'] ?? null,
              body: res.text.slice(0, 4000),
            }),
          )
        : null,
      error?.slice(0, 1000) ?? null,
      started,
      finished,
    ],
  );
}

async function timeline(
  db: PoolClient,
  op: OperationRow,
  description: string,
  data: Record<string, unknown> = {},
) {
  await db.query(
    `insert into contracts.contract_events (tenant_id, contract_id, actor_user_id, type, description, data)
     values ($1, $2, $3, 'published', $4, $5)`,
    [
      op.tenant_id,
      op.contract_id,
      op.authorized_by,
      description,
      JSON.stringify({ environment: op.environment, ...data }),
    ],
  );
}

const LABELS: Record<string, string> = {
  contrato: 'contrato',
  termo: 'termo',
  documento_contrato: 'documento do contrato',
  documento_termo: 'documento do termo',
  ata: 'ata de registro de preços',
  instrumento_cobranca: 'instrumento de cobrança',
};
const label = (t: string) => LABELS[t] ?? t;

async function notify(pool: Pool, op: OperationRow, o: Outcome): Promise<void> {
  const users = [...new Set([op.prepared_by, op.authorized_by].filter((u): u is string => !!u))];
  const title =
    o.status === 'publicada'
      ? `PNCP: ${label(op.record_type)} ${op.kind === 'excluir' ? 'excluído' : op.kind === 'retificar' ? 'retificado' : 'publicado'}`
      : o.status === 'incerta'
        ? `PNCP: envio de ${label(op.record_type)} em conferência`
        : `PNCP: ${label(op.record_type)} não publicado`;
  for (const userId of users) {
    await createInAppNotification(pool, {
      tenantId: op.tenant_id,
      userId,
      type: 'sistema.pncp_operacao',
      title,
      body: o.message,
      href: `/integracoes/pncp/publicacoes/${op.id}`,
    }).catch(() => undefined);
  }
}
