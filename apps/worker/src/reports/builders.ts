import type { PoolClient } from 'pg';
import {
  FINANCE_REPORT_NOTICE,
  type FinanceReportKind,
  type ReportSection,
  buildFinanceReport,
  GENERAL_REPORT_KINDS,
  GENERAL_REPORT_NOTICE,
  type GeneralReportKind,
  buildGeneralReport,
  CHANGE_REPORT_NOTICE,
  buildChangeReport,
  fillTemplate,
  templateValues,
  type ChangeReportKind,
  PR_REPORT_NOTICE,
  type PrReportKind,
  buildPriceRegistrationReport,
} from '@nexmind/database/reports';
import {
  type DocumentInfo,
  type Letterhead,
  br,
  brDateTime,
  documentHtml,
  esc,
  facts,
  section,
  table,
  text,
} from './html.js';

/** Pedido de relatório como está no banco. */
export interface ReportRequest {
  id: string;
  kind:
    | 'inspecao'
    | 'ocorrencia'
    | 'providencias'
    | 'fotografico'
    | 'consolidado'
    | FinanceReportKind
    | ChangeReportKind
    | PrReportKind
    | GeneralReportKind
    | 'minuta_documento'
    | 'minuta_ia';
  title: string;
  /** Obrigatório nos relatórios da fiscalização; opcional nos financeiros. */
  contract_id: string;
  inspection_id: string | null;
  occurrence_id: string | null;
  period_start: string | null;
  period_end: string | null;
  filters: {
    inspectorMembershipId?: string | null;
    onlyNonConformities?: boolean;
    organizationId?: string | null;
    year?: number | null;
    contractIds?: string[] | null;
    instrumentId?: string | null;
    changeId?: string | null;
    priceRegistrationId?: string | null;
    status?: string | null;
    registrationIds?: string[] | null;
    includeValues?: boolean;
    templateId?: string | null;
    days?: number | null;
    documentIds?: string[] | null;
    instanceIds?: string[] | null;
    /** Minuta com apoio de IA: texto revisado congelado no pedido. */
    draftId?: string | null;
    draftVersion?: number | null;
    draftKind?: string | null;
    body?: string | null;
    sources?: { label: string }[] | null;
  };
  verification_code: string;
  created_by: string | null;
}

export interface BuildContext {
  /** Imagem guardada como data URI (só JPEG, PNG e WebP liberados); `null` se não der. */
  image(fileId: string): Promise<string | null>;
  now: Date;
}

const LABELS: Record<string, Record<string, string>> = {
  inspectionStatus: {
    agendada: 'Agendada',
    em_andamento: 'Em andamento',
    concluida: 'Concluída',
    cancelada: 'Cancelada',
  },
  inspectionResult: {
    conforme: 'Conforme',
    conforme_com_ressalvas: 'Conforme com ressalvas',
    nao_conforme: 'Não conforme',
  },
  inspectionKind: {
    presencial: 'Presencial',
    documental: 'Documental',
    remota: 'Remota',
    tecnica: 'Técnica',
    administrativa: 'Administrativa',
    periodica: 'Periódica',
    extraordinaria: 'Extraordinária',
    recebimento: 'Recebimento',
  },
  conformity: {
    conforme: 'Conforme',
    nao_conforme: 'Não conforme',
    parcialmente_conforme: 'Parcialmente conforme',
    nao_aplicavel: 'Não se aplica',
  },
  occurrenceType: {
    nao_conformidade: 'Não conformidade',
    ocorrencia: 'Ocorrência',
    registro: 'Registro',
  },
  severity: { baixa: 'Baixa', media: 'Média', alta: 'Alta', critica: 'Crítica' },
  occurrenceStatus: {
    aberta: 'Aberta',
    em_analise: 'Em análise',
    aguardando_manifestacao: 'Aguardando manifestação',
    em_tratamento: 'Em tratamento',
    resolvida: 'Resolvida',
    encerrada: 'Encerrada',
    cancelada: 'Cancelada',
    reaberta: 'Reaberta',
  },
  actionStatus: {
    pendente: 'Pendente',
    em_andamento: 'Em andamento',
    concluida: 'Concluída',
    cancelada: 'Cancelada',
  },
  priority: { baixa: 'Baixa', media: 'Média', alta: 'Alta', urgente: 'Urgente' },
  communicationStatus: {
    rascunho: 'Rascunho',
    aguardando_aprovacao: 'Aguardando aprovação',
    aprovada: 'Aprovada',
    enviada: 'Enviada',
    recebida: 'Recebida',
    respondida: 'Respondida',
    prazo_esgotado: 'Prazo esgotado',
    cancelada: 'Cancelada',
  },
  measurementStatus: {
    rascunho: 'Em elaboração',
    registrada: 'Registrada',
    atestada: 'Atestada',
    devolvida: 'Devolvida',
    cancelada: 'Cancelada',
  },
  role: {
    manager: 'Gestor',
    technical_inspector: 'Fiscal técnico',
    administrative_inspector: 'Fiscal administrativo',
    sector_inspector: 'Fiscal setorial',
  },
};
const L = (group: string, key: string | null | undefined) =>
  key ? esc(LABELS[group]?.[key] ?? key) : '—';
const badge = (group: string, key: string | null | undefined) =>
  key ? `<span class="badge ${esc(key)}">${L(group, key)}</span>` : '—';

async function one<T>(client: PoolClient, q: string, params: unknown[]): Promise<T> {
  const { rows } = await client.query(q, params);
  return rows[0] as T;
}
async function many<T>(client: PoolClient, q: string, params: unknown[]): Promise<T[]> {
  const { rows } = await client.query(q, params);
  return rows as T[];
}

// ------------------------------------------------------------------------------------------
// Partes comuns

interface ContractHead {
  number: string;
  object: string;
  supplier: string;
  starts_on: string;
  ends_on: string;
  organization: string;
  legal_name: string;
  cnpj: string | null;
  city: string | null;
  uf: string | null;
  timezone: string;
}

async function contractHead(client: PoolClient, contractId: string): Promise<ContractHead> {
  return one<ContractHead>(
    client,
    `select c.number, c.object, s.name as supplier, c.starts_on::text as starts_on,
       c.ends_on::text as ends_on, o.name as organization, o.legal_name, o.cnpj, o.city, o.uf,
       t.timezone
     from contracts.contracts c
     join contracts.suppliers s on s.id = c.supplier_id
     join core.organizations o on o.id = c.organization_id
     join core.tenants t on t.id = c.tenant_id
     where c.id = $1`,
    [contractId],
  );
}

async function letterhead(
  client: PoolClient,
  head: ContractHead,
  ctx: BuildContext,
): Promise<Letterhead> {
  const setting = await many<{ file_id: string | null }>(
    client,
    `select value->>'fileId' as file_id from core.tenant_settings where key = 'identidade.brasao'`,
    [],
  );
  const fileId = setting[0]?.file_id;
  return {
    legalName: head.legal_name,
    cnpj: head.cnpj,
    city: head.city,
    uf: head.uf,
    coatOfArms: fileId ? await ctx.image(fileId) : null,
  };
}

async function contractSection(client: PoolClient, contractId: string, head: ContractHead) {
  const team = await many<{ role: string; name: string }>(
    client,
    `select d.role, u.full_name as name from contracts.contract_designations d
     join core.memberships m on m.id = d.membership_id join core.users u on u.id = m.user_id
     where d.contract_id = $1 and d.revoked_at is null
       and (d.ends_on is null or d.ends_on >= current_date)
     order by case d.role when 'manager' then 0 else 1 end, u.full_name`,
    [contractId],
  );
  return section(
    'Contrato',
    facts([
      ['Contrato', esc(head.number)],
      ['Fornecedor', esc(head.supplier)],
      ['Vigência', `${br(head.starts_on)} a ${br(head.ends_on)}`],
      ['Unidade contratante', esc(head.organization)],
      ['Objeto', esc(head.object)],
      [
        'Gestão e fiscalização',
        team.map((t) => `${esc(t.name)} (${L('role', t.role)})`).join('<br>') || '—',
      ],
    ]),
  );
}

interface EvidenceRow {
  id: string;
  file_id: string;
  name: string;
  mime_type: string;
  sha256: string;
  file_status: string;
  description: string | null;
  captured_at: Date | null;
  latitude: string | null;
  longitude: string | null;
  created_at: Date;
  author: string;
  question: string | null;
}

async function evidences(client: PoolClient, where: string, params: unknown[]) {
  return many<EvidenceRow>(
    client,
    `select e.id, e.file_id, f.original_name as name, f.mime_type, f.sha256,
       f.status as file_status, e.description, e.captured_at, e.latitude::text as latitude,
       e.longitude::text as longitude, e.created_at, u.full_name as author,
       it.position || '. ' || it.question as question
     from contracts.inspection_evidences e
     join core.files f on f.id = e.file_id
     left join core.users u on u.id = e.created_by
     left join contracts.inspection_checklist_responses r on r.id = e.checklist_response_id
     left join contracts.checklist_template_items it on it.id = r.template_item_id
     where e.status = 'ativa' and ${where}
     order by e.created_at`,
    params,
  );
}

function evidenceTable(list: EvidenceRow[], tz: string) {
  return table(
    ['Arquivo', 'Descrição', 'Enviado em', 'Por', 'SHA-256'],
    list.map((e) => [
      esc(e.name),
      esc([e.question, e.description].filter(Boolean).join(' — ')) || '—',
      esc(brDateTime(e.created_at, tz)),
      esc(e.author),
      `<span class="hash">${esc(e.sha256)}</span>`,
    ]),
    'Nenhuma evidência anexada.',
  );
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_PHOTOS = 60;

async function photoGrid(list: EvidenceRow[], ctx: BuildContext, tz: string) {
  const photos = list.filter((e) => IMAGE_TYPES.has(e.mime_type) && e.file_status === 'stored');
  const figures: string[] = [];
  for (const e of photos.slice(0, MAX_PHOTOS)) {
    const src = await ctx.image(e.file_id);
    if (!src) continue;
    const where =
      e.latitude && e.longitude ? ` · Local: ${esc(e.latitude)}, ${esc(e.longitude)}` : '';
    figures.push(`<figure><img src="${src}" alt="${esc(e.name)}"><figcaption>
      <strong>${esc([e.question, e.description].filter(Boolean).join(' — ') || e.name)}</strong><br>
      ${e.captured_at ? `Captura: ${esc(brDateTime(e.captured_at, tz))} · ` : ''}Envio: ${esc(brDateTime(e.created_at, tz))} por ${esc(e.author)}${where}<br>
      <span class="hash">SHA-256 ${esc(e.sha256)}</span></figcaption></figure>`);
  }
  const others = list.length - figures.length;
  const note =
    photos.length > MAX_PHOTOS
      ? `<p class="muted">Exibidas as primeiras ${MAX_PHOTOS} fotos de ${photos.length}.</p>`
      : others > 0
        ? `<p class="muted">${others} evidência(s) sem pré-visualização (documentos, HEIC ou arquivo ainda em verificação) estão listadas na tabela.</p>`
        : '';
  return figures.length
    ? `<div class="photos">${figures.join('')}</div>${note}`
    : '<p class="muted">Nenhuma foto disponível para exibição.</p>';
}

function occurrenceRows(
  list: {
    number: number;
    year: number;
    type: string;
    severity: string;
    status: string;
    identified_on: string;
    description: string;
  }[],
) {
  return table(
    ['Nº', 'Tipo', 'Gravidade', 'Situação', 'Identificada', 'Descrição'],
    list.map((o) => [
      `${o.number}/${o.year}`,
      L('occurrenceType', o.type),
      badge('severity', o.severity),
      L('occurrenceStatus', o.status),
      br(o.identified_on),
      esc(o.description),
    ]),
    'Nenhuma ocorrência registrada.',
  );
}

function actionRows(
  list: {
    required_action: string;
    responsible: string;
    due_on: string;
    priority: string;
    status: string;
    completed_on: string | null;
    status_reason: string | null;
    origin: string | null;
  }[],
) {
  return table(
    ['Providência', 'Origem', 'Responsável', 'Prazo', 'Prioridade', 'Situação'],
    list.map((a) => [
      esc(a.required_action) +
        (a.status === 'concluida' && a.status_reason
          ? `<br><span class="muted">Concluída em ${br(a.completed_on)}: ${esc(a.status_reason)}</span>`
          : ''),
      esc(a.origin ?? '—'),
      esc(a.responsible),
      br(a.due_on),
      L('priority', a.priority),
      L('actionStatus', a.status),
    ]),
    'Nenhuma providência registrada.',
  );
}

const ACTION_SELECT = `
  select a.required_action, coalesce(u.full_name, a.responsible_name) as responsible,
    a.due_on::text as due_on, a.priority, a.status, a.completed_on::text as completed_on,
    a.status_reason,
    case when o.id is not null then 'Ocorrência ' || o.number || '/' || o.year
         when i.id is not null then 'Inspeção ' || i.number || '/' || i.year end as origin
  from contracts.corrective_actions a
  left join core.memberships m on m.id = a.responsible_membership_id
  left join core.users u on u.id = m.user_id
  left join contracts.contract_occurrences o on o.id = a.occurrence_id
  left join contracts.inspections i on i.id = a.inspection_id`;

const OCCURRENCE_SELECT = `
  select o.number, o.year, o.type, o.severity, o.status, o.identified_on::text as identified_on,
    o.description
  from contracts.contract_occurrences o`;

// ------------------------------------------------------------------------------------------
// Tipos de relatório

async function inspectionBody(client: PoolClient, r: ReportRequest, ctx: BuildContext, tz: string) {
  const i = await one<{
    number: number;
    year: number;
    kind: string;
    status: string;
    scheduled_start: Date;
    started_at: Date | null;
    completed_at: Date | null;
    location: string | null;
    objective: string;
    description: string | null;
    observations: string | null;
    pending_issues: string | null;
    result: string | null;
    status_reason: string | null;
    responsible: string;
    checklist: string | null;
  }>(
    client,
    `select i.number, i.year, i.kind, i.status, i.scheduled_start, i.started_at, i.completed_at,
       i.location, i.objective, i.description, i.observations, i.pending_issues, i.result,
       i.status_reason, u.full_name as responsible,
       t.name || ' (versão ' || v.version_number || ')' as checklist
     from contracts.inspections i
     join core.memberships m on m.id = i.responsible_membership_id
     join core.users u on u.id = m.user_id
     left join contracts.checklist_template_versions v on v.id = i.checklist_version_id
     left join contracts.checklist_templates t on t.id = v.template_id
     where i.id = $1`,
    [r.inspection_id],
  );
  const participants = await many<{ name: string; role: string | null }>(
    client,
    `select coalesce(u.full_name, p.name) as name, p.role from contracts.inspection_participants p
     left join core.memberships m on m.id = p.membership_id left join core.users u on u.id = m.user_id
     where p.inspection_id = $1 order by p.created_at`,
    [r.inspection_id],
  );
  const answers = await many<{
    position: number;
    section: string | null;
    question: string;
    response_type: string;
    conformity: string | null;
    boolean_value: boolean | null;
    text_value: string | null;
    number_value: string | null;
    date_value: string | null;
    observation: string | null;
  }>(
    client,
    `select it.position, it.section, it.question, it.response_type, rs.conformity,
       rs.boolean_value, rs.text_value, rs.number_value::text as number_value,
       rs.date_value::text as date_value, rs.observation
     from contracts.inspections i
     join contracts.checklist_template_items it on it.template_version_id = i.checklist_version_id
     left join contracts.inspection_checklist_responses rs
       on rs.inspection_id = i.id and rs.template_item_id = it.id
     where i.id = $1 order by it.position`,
    [r.inspection_id],
  );
  const answer = (a: (typeof answers)[number]) =>
    a.conformity
      ? badge('conformity', a.conformity)
      : a.boolean_value !== null
        ? a.boolean_value
          ? 'Sim'
          : 'Não'
        : a.text_value
          ? esc(a.text_value)
          : a.number_value
            ? esc(a.number_value)
            : a.date_value
              ? br(a.date_value)
              : '<span class="muted">Sem resposta</span>';
  const occurrences = await many<Parameters<typeof occurrenceRows>[0][number]>(
    client,
    `${OCCURRENCE_SELECT} where o.inspection_id = $1 order by o.year, o.number`,
    [r.inspection_id],
  );
  const actions = await many<Parameters<typeof actionRows>[0][number]>(
    client,
    `${ACTION_SELECT} where a.inspection_id = $1 order by a.due_on`,
    [r.inspection_id],
  );
  const ev = await evidences(
    client,
    `(e.inspection_id = $1 or e.checklist_response_id in (
       select id from contracts.inspection_checklist_responses where inspection_id = $1))`,
    [r.inspection_id],
  );
  return [
    section(
      'Inspeção',
      facts([
        ['Número', `${i.number}/${i.year}`],
        ['Tipo', L('inspectionKind', i.kind)],
        ['Situação', L('inspectionStatus', i.status)],
        ['Resultado', badge('inspectionResult', i.result)],
        ['Agendada para', esc(brDateTime(i.scheduled_start, tz))],
        [
          'Realização',
          i.started_at
            ? `${esc(brDateTime(i.started_at, tz))} a ${esc(brDateTime(i.completed_at, tz))}`
            : '—',
        ],
        ['Local', esc(i.location ?? '—')],
        ['Responsável', esc(i.responsible)],
        ['Checklist aplicado', esc(i.checklist ?? 'Sem checklist')],
        [
          'Participantes',
          participants.map((p) => esc(p.role ? `${p.name} (${p.role})` : p.name)).join('<br>') ||
            '—',
        ],
      ]) +
        `<h3>Objetivo</h3>${text(i.objective)}` +
        (i.description ? `<h3>Descrição</h3>${text(i.description)}` : '') +
        (i.status === 'cancelada' ? `<h3>Motivo do cancelamento</h3>${text(i.status_reason)}` : ''),
    ),
    section(
      'Checklist',
      table(
        ['Nº', 'Pergunta', 'Resposta', 'Observação'],
        answers.map((a) => [
          a.position,
          esc(a.section ? `${a.section}: ${a.question}` : a.question),
          answer(a),
          esc(a.observation ?? ''),
        ]),
        'Inspeção sem checklist.',
      ),
    ),
    section(
      'Conclusões',
      `<h3>Observações do fiscal</h3>${text(i.observations)}<h3>Pendências</h3>${text(i.pending_issues)}`,
    ),
    section('Ocorrências registradas na inspeção', occurrenceRows(occurrences)),
    section('Providências', actionRows(actions)),
    section('Evidências', evidenceTable(ev, tz) + (await photoGrid(ev, ctx, tz))),
    `<div class="signatures"><div>${esc(i.responsible)}<br>Responsável pela inspeção</div><div>Gestor do contrato</div></div>`,
  ].join('');
}

async function occurrenceBody(client: PoolClient, r: ReportRequest, ctx: BuildContext, tz: string) {
  const o = await one<{
    number: number;
    year: number;
    type: string;
    category: string;
    severity: string;
    status: string;
    description: string;
    identified_on: string;
    location: string | null;
    recommended_actions: string | null;
    due_on: string | null;
    status_reason: string | null;
    closed_at: Date | null;
    handler: string | null;
    author: string | null;
    inspection: string | null;
    corrects: string | null;
  }>(
    client,
    `select o.number, o.year, o.type, o.category, o.severity, o.status, o.description,
       o.identified_on::text as identified_on, o.location, o.recommended_actions,
       o.due_on::text as due_on, o.status_reason, o.closed_at, hu.full_name as handler,
       cu.full_name as author, i.number || '/' || i.year as inspection,
       co.number || '/' || co.year as corrects
     from contracts.contract_occurrences o
     left join core.memberships hm on hm.id = o.handler_membership_id
     left join core.users hu on hu.id = hm.user_id
     left join core.users cu on cu.id = o.created_by
     left join contracts.inspections i on i.id = o.inspection_id
     left join contracts.contract_occurrences co on co.id = o.corrects_id
     where o.id = $1`,
    [r.occurrence_id],
  );
  const history = await many<{
    occurred_at: Date;
    from_status: string | null;
    to_status: string | null;
    reason: string | null;
    actor: string | null;
  }>(
    client,
    `select h.occurred_at, h.from_status, h.to_status, h.reason, u.full_name as actor
     from contracts.inspection_record_history h left join core.users u on u.id = h.actor_user_id
     where h.record_id = $1 and (h.to_status is not null or h.reason is not null)
     order by h.occurred_at`,
    [r.occurrence_id],
  );
  const actions = await many<Parameters<typeof actionRows>[0][number]>(
    client,
    `${ACTION_SELECT} where a.occurrence_id = $1 order by a.due_on`,
    [r.occurrence_id],
  );
  const comms = await many<{
    number: number;
    year: number;
    subject: string;
    status: string;
    sent_at: Date | null;
    response_due_on: string | null;
    response_text: string | null;
  }>(
    client,
    `select number, year, subject, status, sent_at, response_due_on::text as response_due_on,
       response_text
     from contracts.occurrence_communications where occurrence_id = $1 order by year, number`,
    [r.occurrence_id],
  );
  const ev = await evidences(client, 'e.occurrence_id = $1', [r.occurrence_id]);
  return [
    section(
      'Ocorrência',
      facts([
        ['Número', `${o.number}/${o.year}`],
        ['Tipo', L('occurrenceType', o.type)],
        ['Categoria', esc(o.category.replace(/_/g, ' '))],
        ['Gravidade', badge('severity', o.severity)],
        ['Situação', L('occurrenceStatus', o.status)],
        ['Identificada em', br(o.identified_on)],
        ['Local', esc(o.location ?? '—')],
        ['Registrada por', esc(o.author ?? '—')],
        ['Responsável pelo tratamento', esc(o.handler ?? '—')],
        ['Prazo', br(o.due_on)],
        ['Inspeção de origem', esc(o.inspection ?? '—')],
        ['Corrige a ocorrência', esc(o.corrects ?? '—')],
      ]) +
        `<h3>Descrição</h3>${text(o.description)}` +
        `<h3>Providências recomendadas</h3>${text(o.recommended_actions)}` +
        (o.closed_at
          ? `<h3>Encerramento</h3>${text(`${brDateTime(o.closed_at, tz)}: ${o.status_reason ?? ''}`)}`
          : ''),
    ),
    section(
      'Andamento',
      table(
        ['Data', 'Situação', 'Justificativa', 'Por'],
        history.map((h) => [
          esc(brDateTime(h.occurred_at, tz)),
          h.to_status
            ? `${h.from_status ? `${L('occurrenceStatus', h.from_status)} → ` : ''}${L('occurrenceStatus', h.to_status)}`
            : 'Alteração',
          esc(h.reason ?? ''),
          esc(h.actor ?? 'Sistema'),
        ]),
        'Sem registros de andamento.',
      ),
    ),
    section('Providências', actionRows(actions)),
    section(
      'Comunicações ao fornecedor',
      table(
        ['Nº', 'Assunto', 'Situação', 'Enviada em', 'Prazo de resposta', 'Manifestação'],
        comms.map((c) => [
          `${c.number}/${c.year}`,
          esc(c.subject),
          L('communicationStatus', c.status),
          esc(brDateTime(c.sent_at, tz)),
          br(c.response_due_on),
          esc(c.response_text ?? ''),
        ]),
        'Nenhuma comunicação.',
      ),
    ),
    section('Evidências', evidenceTable(ev, tz) + (await photoGrid(ev, ctx, tz))),
  ].join('');
}

function periodClause(column: string, r: ReportRequest, params: unknown[]): string {
  const parts: string[] = [];
  if (r.period_start) {
    params.push(r.period_start);
    parts.push(`${column} >= $${params.length}::date`);
  }
  if (r.period_end) {
    params.push(r.period_end);
    parts.push(`${column} < $${params.length}::date + 1`);
  }
  return parts.length ? ` and ${parts.join(' and ')}` : '';
}

async function actionsBody(client: PoolClient, r: ReportRequest) {
  const params: unknown[] = [r.contract_id];
  let where = `a.contract_id = $1${periodClause('a.due_on', r, params)}`;
  if (r.filters.onlyNonConformities) where += ` and o.type = 'nao_conformidade'`;
  const list = await many<Parameters<typeof actionRows>[0][number]>(
    client,
    `${ACTION_SELECT} where ${where} order by a.due_on`,
    params,
  );
  const open = list.filter((a) => a.status === 'pendente' || a.status === 'em_andamento');
  const today = new Date().toISOString().slice(0, 10);
  return [
    section(
      'Resumo',
      facts([
        ['Providências no período', String(list.length)],
        ['Em aberto', String(open.length)],
        ['Vencidas', String(open.filter((a) => a.due_on < today).length)],
        ['Concluídas', String(list.filter((a) => a.status === 'concluida').length)],
      ]),
    ),
    section('Providências', actionRows(list)),
  ].join('');
}

async function photoBody(client: PoolClient, r: ReportRequest, ctx: BuildContext, tz: string) {
  const params: unknown[] = [];
  let where: string;
  if (r.inspection_id) {
    params.push(r.inspection_id);
    where = `(e.inspection_id = $1 or e.checklist_response_id in (
      select id from contracts.inspection_checklist_responses where inspection_id = $1))`;
  } else {
    params.push(r.contract_id);
    where = `e.contract_id = $1${periodClause('e.created_at', r, params)}`;
  }
  const ev = await evidences(client, where, params);
  return (
    section('Fotos', await photoGrid(ev, ctx, tz)) +
    section('Lista de evidências', evidenceTable(ev, tz))
  );
}

async function consolidatedBody(client: PoolClient, r: ReportRequest, tz: string) {
  const inspector = r.filters.inspectorMembershipId ?? null;
  const ip: unknown[] = [r.contract_id];
  let iw = `i.contract_id = $1${periodClause('i.scheduled_start', r, ip)}`;
  if (inspector) {
    ip.push(inspector);
    iw += ` and i.responsible_membership_id = $${ip.length}`;
  }
  const inspections = await many<{
    number: number;
    year: number;
    kind: string;
    status: string;
    result: string | null;
    scheduled_start: Date;
    responsible: string;
    objective: string;
  }>(
    client,
    `select i.number, i.year, i.kind, i.status, i.result, i.scheduled_start,
       u.full_name as responsible, i.objective
     from contracts.inspections i
     join core.memberships m on m.id = i.responsible_membership_id join core.users u on u.id = m.user_id
     where ${iw} order by i.scheduled_start`,
    ip,
  );
  const op: unknown[] = [r.contract_id];
  let ow = `o.contract_id = $1${periodClause('o.identified_on', r, op)}`;
  if (r.filters.onlyNonConformities) ow += ` and o.type = 'nao_conformidade'`;
  if (inspector) {
    op.push(inspector);
    ow += ` and o.created_by = (select user_id from core.memberships where id = $${op.length})`;
  }
  const occurrences = await many<Parameters<typeof occurrenceRows>[0][number]>(
    client,
    `${OCCURRENCE_SELECT} where ${ow} order by o.identified_on, o.number`,
    op,
  );
  const ap: unknown[] = [r.contract_id];
  const actions = await many<Parameters<typeof actionRows>[0][number]>(
    client,
    `${ACTION_SELECT} where a.contract_id = $1${periodClause('a.due_on', r, ap)} order by a.due_on`,
    ap,
  );
  const cp: unknown[] = [r.contract_id];
  const comms = await many<{
    number: number;
    year: number;
    subject: string;
    status: string;
    sent_at: Date | null;
    response_due_on: string | null;
  }>(
    client,
    `select number, year, subject, status, sent_at, response_due_on::text as response_due_on
     from contracts.occurrence_communications
     where contract_id = $1 and status <> 'cancelada'${periodClause('created_at', r, cp)}
     order by year, number`,
    cp,
  );
  const mp: unknown[] = [r.contract_id];
  const measurements = await many<{
    number: number;
    year: number;
    period_start: string;
    period_end: string;
    status: string;
    items: number;
  }>(
    client,
    `select m.number, m.year, m.period_start::text as period_start, m.period_end::text as period_end,
       m.status, (select count(*)::int from contracts.measurement_items mi where mi.measurement_id = m.id) as items
     from contracts.contract_measurements m
     where m.contract_id = $1 and m.status <> 'cancelada'${periodClause('m.period_start', r, mp)}
     order by m.period_start`,
    mp,
  );
  const count = <T>(list: T[], f: (x: T) => boolean) => String(list.filter(f).length);
  return [
    section(
      'Resumo do período',
      facts([
        ['Inspeções', String(inspections.length)],
        ['Concluídas', count(inspections, (i) => i.status === 'concluida')],
        ['Não conformes', count(inspections, (i) => i.result === 'nao_conforme')],
        ['Ocorrências', String(occurrences.length)],
        [
          'Ocorrências em aberto',
          count(occurrences, (o) => !['resolvida', 'encerrada', 'cancelada'].includes(o.status)),
        ],
        ['Críticas', count(occurrences, (o) => o.severity === 'critica')],
        [
          'Providências em aberto',
          count(actions, (a) => a.status === 'pendente' || a.status === 'em_andamento'),
        ],
        [
          'Comunicações sem resposta',
          count(comms, (c) => ['enviada', 'recebida', 'prazo_esgotado'].includes(c.status)),
        ],
      ]),
    ),
    section(
      'Inspeções',
      table(
        ['Nº', 'Data', 'Tipo', 'Responsável', 'Situação', 'Resultado', 'Objetivo'],
        inspections.map((i) => [
          `${i.number}/${i.year}`,
          esc(brDateTime(i.scheduled_start, tz)),
          L('inspectionKind', i.kind),
          esc(i.responsible),
          L('inspectionStatus', i.status),
          badge('inspectionResult', i.result),
          esc(i.objective),
        ]),
        'Nenhuma inspeção no período.',
      ),
    ),
    section('Ocorrências', occurrenceRows(occurrences)),
    section('Providências', actionRows(actions)),
    section(
      'Comunicações',
      table(
        ['Nº', 'Assunto', 'Situação', 'Enviada em', 'Prazo de resposta'],
        comms.map((c) => [
          `${c.number}/${c.year}`,
          esc(c.subject),
          L('communicationStatus', c.status),
          esc(brDateTime(c.sent_at, tz)),
          br(c.response_due_on),
        ]),
        'Nenhuma comunicação no período.',
      ),
    ),
    section(
      'Medições preparatórias',
      table(
        ['Nº', 'Período', 'Itens', 'Situação'],
        measurements.map((m) => [
          `${m.number}/${m.year}`,
          `${br(m.period_start)} a ${br(m.period_end)}`,
          m.items,
          L('measurementStatus', m.status),
        ]),
        'Nenhuma medição no período.',
      ) +
        '<p class="muted">Medição preparatória não substitui a liquidação da despesa nem o recebimento definitivo.</p>',
    ),
  ].join('');
}

// ------------------------------------------------------------------------------------------
// Relatórios financeiros (fase 06): dados montados em @nexmind/database/reports

const brl = (v: string) => {
  const negative = v.startsWith('-');
  const [int = '0', frac = ''] = v.replace('-', '').split('.');
  return `${negative ? '-' : ''}R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${(frac + '00').slice(0, 2)}`;
};

function sectionTable(s: ReportSection): string {
  const rows = s.rows.map((row) =>
    row.map((cell, i) => {
      if (cell === null) return null;
      const kind = s.columns[i]?.kind;
      if (kind === 'money') return `<span class="num">${esc(brl(String(cell)))}</span>`;
      if (kind === 'date') return esc(br(String(cell)));
      return esc(cell);
    }),
  );
  return (
    table(
      s.columns.map((c) => c.label),
      rows,
      s.empty,
    ) + (s.note ? `<p class="muted">${esc(s.note)}</p>` : '')
  );
}

async function financeReportHtml(
  client: PoolClient,
  r: ReportRequest,
  ctx: BuildContext,
): Promise<{ html: string; fileName: string }> {
  const data = await buildFinanceReport(
    async <T>(text: string, params: unknown[]) => (await client.query(text, params)).rows as T[],
    {
      kind: r.kind as FinanceReportKind,
      contractId: r.contract_id ?? null,
      organizationId: r.filters.organizationId ?? null,
      year: r.filters.year ?? null,
      periodStart: r.period_start,
      periodEnd: r.period_end,
      contractIds: r.filters.contractIds ?? null,
    },
  );
  const org = await one<{
    legal_name: string;
    cnpj: string | null;
    city: string | null;
    uf: string | null;
    timezone: string | null;
  }>(
    client,
    `select o.legal_name, o.cnpj, o.city, o.uf, t.timezone
     from core.organizations o join core.tenants t on t.id = o.tenant_id where o.id = $1`,
    [data.organizationId],
  );
  const tz = org?.timezone || 'America/Sao_Paulo';
  const issuer = await one<{ name: string } | undefined>(
    client,
    'select full_name as name from core.users where id = $1',
    [r.created_by],
  );
  const setting = await many<{ file_id: string | null }>(
    client,
    `select value->>'fileId' as file_id from core.tenant_settings where key = 'identidade.brasao'`,
    [],
  );
  const fileId = setting[0]?.file_id;
  const head: Letterhead = {
    legalName: org?.legal_name ?? '',
    cnpj: org?.cnpj ?? null,
    city: org?.city ?? null,
    uf: org?.uf ?? null,
    coatOfArms: fileId ? await ctx.image(fileId) : null,
  };
  const info: DocumentInfo = {
    title: r.title,
    verificationCode: r.verification_code,
    issuedAt: ctx.now,
    issuedBy: issuer?.name ?? 'usuário do sistema',
    timezone: tz,
    verifyPath: 'Financeiro > Relatórios > Conferir código',
    disclaimer: FINANCE_REPORT_NOTICE,
  };
  const body =
    (data.facts.length ? facts(data.facts.map(([k, v]) => [k, esc(v)] as [string, string])) : '') +
    data.sections.map((s) => section(s.title, sectionTable(s))).join('');
  const html = documentHtml(head, info, body);
  return { html, fileName: `${slugOf(r.title)}-${r.verification_code}.pdf` };
}

async function organizationHead(
  client: PoolClient,
  organizationId: string | null,
  ctx: BuildContext,
): Promise<{ head: Letterhead; tz: string }> {
  const org = await one<{
    legal_name: string;
    cnpj: string | null;
    city: string | null;
    uf: string | null;
    timezone: string | null;
  }>(
    client,
    `select o.legal_name, o.cnpj, o.city, o.uf, t.timezone
     from core.organizations o join core.tenants t on t.id = o.tenant_id where o.id = $1`,
    [organizationId],
  );
  const setting = await many<{ file_id: string | null }>(
    client,
    `select value->>'fileId' as file_id from core.tenant_settings where key = 'identidade.brasao'`,
    [],
  );
  const fileId = setting[0]?.file_id;
  return {
    head: {
      legalName: org?.legal_name ?? '',
      cnpj: org?.cnpj ?? null,
      city: org?.city ?? null,
      uf: org?.uf ?? null,
      coatOfArms: fileId ? await ctx.image(fileId) : null,
    },
    tz: org?.timezone || 'America/Sao_Paulo',
  };
}

const issuerName = async (client: PoolClient, userId: string | null) =>
  (
    await one<{ name: string } | undefined>(
      client,
      'select full_name as name from core.users where id = $1',
      [userId],
    )
  )?.name ?? 'usuário do sistema';

/** Dados prontos de um relatório agendado (construtor ou central), no papel timbrado. */
export interface SectionsReport {
  title: string;
  facts: [string, string][];
  sections: ReportSection[];
  organizationId: string | null;
  userId: string;
  verificationCode: string;
  disclaimer: string;
}

/** HTML de um relatório agendado, com o alcance do destinatário já aplicado nos dados. */
export async function sectionsReportHtml(
  client: PoolClient,
  r: SectionsReport,
  ctx: BuildContext,
): Promise<{ html: string; fileName: string }> {
  const orgId =
    r.organizationId ??
    (
      await one<{ id: string } | undefined>(
        client,
        'select id from core.organizations order by created_at limit 1',
        [],
      )
    )?.id ??
    null;
  const { head, tz } = await organizationHead(client, orgId, ctx);
  const info: DocumentInfo = {
    title: r.title,
    subtitle: 'Relatório agendado',
    verificationCode: r.verificationCode,
    issuedAt: ctx.now,
    issuedBy: await issuerName(client, r.userId),
    timezone: tz,
    verifyPath: 'Inteligência > Relatórios > Conferir código',
    disclaimer: r.disclaimer,
  };
  const body =
    (r.facts.length ? facts(r.facts.map(([k, v]) => [k, esc(v)] as [string, string])) : '') +
    r.sections.map((s) => section(s.title, sectionTable(s))).join('');
  return {
    html: documentHtml(head, info, body),
    fileName: `${slugOf(r.title)}-${r.verificationCode}.pdf`,
  };
}

// ------------------------------------------------------------------------------------------
// Alterações contratuais (fase 07): relatórios e minutas a partir dos modelos do órgão

const query =
  (client: PoolClient) =>
  async <T>(text: string, params: unknown[]) =>
    (await client.query(text, params)).rows as T[];

async function changeReportHtml(
  client: PoolClient,
  r: ReportRequest,
  ctx: BuildContext,
): Promise<{ html: string; fileName: string }> {
  const data = await buildChangeReport(query(client), {
    kind: r.kind as ChangeReportKind,
    contractId: r.contract_id ?? null,
    organizationId: r.filters.organizationId ?? null,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    contractIds: r.filters.contractIds ?? null,
  });
  const { head, tz } = await organizationHead(client, data.organizationId, ctx);
  const moneyFacts = new Set(['Valor inicial', 'Valor inicial atualizado', 'Valor atual']);
  const dateFacts = new Set(['Fim da vigência atual']);
  const info: DocumentInfo = {
    title: r.title,
    verificationCode: r.verification_code,
    issuedAt: ctx.now,
    issuedBy: await issuerName(client, r.created_by),
    timezone: tz,
    verifyPath: 'Alterações > Relatórios > Conferir código',
    disclaimer: CHANGE_REPORT_NOTICE,
  };
  const body =
    (data.facts.length
      ? facts(
          data.facts.map(
            ([k, v]) =>
              [
                k,
                esc(
                  moneyFacts.has(k)
                    ? brl(v)
                    : dateFacts.has(k)
                      ? br(v)
                      : v.replace(/(\d{4})-(\d{2})-(\d{2})/g, '$3/$2/$1'),
                ),
              ] as [string, string],
          ),
        )
      : '') + data.sections.map((s) => section(s.title, sectionTable(s))).join('');
  return {
    html: documentHtml(head, info, body),
    fileName: `${slugOf(r.title)}-${r.verification_code}.pdf`,
  };
}

// ------------------------------------------------------------------------------------------
// Atas de registro de preços (fase 08)

async function priceRegistrationReportHtml(
  client: PoolClient,
  r: ReportRequest,
  ctx: BuildContext,
): Promise<{ html: string; fileName: string }> {
  const data = await buildPriceRegistrationReport(query(client), {
    kind: r.kind as PrReportKind,
    priceRegistrationId: r.filters.priceRegistrationId ?? null,
    organizationId: r.filters.organizationId ?? null,
    status: r.filters.status ?? null,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    registrationIds: r.filters.registrationIds ?? null,
    includeValues: r.filters.includeValues === true,
  });
  const { head, tz } = await organizationHead(client, data.organizationId, ctx);
  const info: DocumentInfo = {
    title: r.title,
    verificationCode: r.verification_code,
    issuedAt: ctx.now,
    issuedBy: await issuerName(client, r.created_by),
    timezone: tz,
    verifyPath: 'Atas > Relatórios > Conferir código',
    disclaimer: PR_REPORT_NOTICE,
  };
  const body =
    (data.facts.length ? facts(data.facts.map(([k, v]) => [k, esc(v)] as [string, string])) : '') +
    data.sections.map((s) => section(s.title, sectionTable(s))).join('');
  return {
    html: documentHtml(head, info, body),
    fileName: `${slugOf(r.title)}-${r.verification_code}.pdf`,
  };
}

// ------------------------------------------------------------------------------------------
// Central de relatórios (fase 10): contratos, execução, documentos e tarefas

async function generalReportHtml(
  client: PoolClient,
  r: ReportRequest,
  ctx: BuildContext,
): Promise<{ html: string; fileName: string }> {
  const data = await buildGeneralReport(query(client), {
    kind: r.kind as GeneralReportKind,
    contractId: r.contract_id ?? null,
    organizationId: r.filters.organizationId ?? null,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    days: r.filters.days ?? null,
    contractIds: r.filters.contractIds ?? null,
    documentIds: r.filters.documentIds ?? null,
    instanceIds: r.filters.instanceIds ?? null,
  });
  const { head, tz } = await organizationHead(client, data.organizationId, ctx);
  const info: DocumentInfo = {
    title: r.title,
    verificationCode: r.verification_code,
    issuedAt: ctx.now,
    issuedBy: await issuerName(client, r.created_by),
    timezone: tz,
    verifyPath: 'Inteligência > Relatórios > Conferir código',
    disclaimer: GENERAL_REPORT_NOTICE,
  };
  const body =
    (data.facts.length ? facts(data.facts.map(([k, v]) => [k, esc(v)] as [string, string])) : '') +
    data.sections.map((s) => section(s.title, sectionTable(s))).join('');
  return {
    html: documentHtml(head, info, body),
    fileName: `${slugOf(r.title)}-${r.verification_code}.pdf`,
  };
}

async function draftHtml(
  client: PoolClient,
  r: ReportRequest,
  ctx: BuildContext,
): Promise<{ html: string; fileName: string }> {
  const template = await one<{ name: string; body_html: string; version: number } | undefined>(
    client,
    'select name, body_html, version from contracts.change_document_templates where id = $1',
    [r.filters.templateId],
  );
  if (!template) throw new Error('modelo da minuta não encontrado');
  const tzRow = await one<{ today: string }>(
    client,
    `select (now() at time zone coalesce(
       (select timezone from core.tenants where id = current_setting('app.tenant_id')::uuid),
       'America/Sao_Paulo'))::date::text as today`,
    [],
  );
  const { values, organizationId } = await templateValues(
    query(client),
    { instrumentId: r.filters.instrumentId ?? null, changeId: r.filters.changeId ?? null },
    tzRow.today,
  );
  const { head, tz } = await organizationHead(client, organizationId, ctx);
  const info: DocumentInfo = {
    title: r.title,
    subtitle: `Modelo "${template.name}", versão ${template.version}`,
    verificationCode: r.verification_code,
    issuedAt: ctx.now,
    issuedBy: await issuerName(client, r.created_by),
    timezone: tz,
    verifyPath: 'Alterações > Relatórios > Conferir código',
    disclaimer:
      'Minuta para análise, sem valor de documento assinado. O documento oficial é o assinado e publicado.',
    watermark: 'MINUTA',
  };
  return {
    html: documentHtml(
      head,
      info,
      `<div class="draft">${fillTemplate(template.body_html, values)}</div>`,
    ),
    fileName: `${slugOf(r.title)}-${r.verification_code}.pdf`,
  };
}

/** Texto da minuta (parágrafos, "## " título, "- " item) em HTML escapado, sem as marcas [F1]. */
export function draftBodyHtml(body: string): string {
  const clean = body.replace(/[ \t]?\[F\d+(?:\s*,\s*F\d+)*\]/g, '');
  return clean
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      if (block.startsWith('## ')) return `<h3>${esc(block.slice(3).trim())}</h3>`;
      const lines = block.split('\n');
      if (lines.every((l) => /^\s*[-*] /.test(l))) {
        return `<ul>${lines.map((l) => `<li>${esc(l.replace(/^\s*[-*] /, ''))}</li>`).join('')}</ul>`;
      }
      return `<p>${lines.map((l) => esc(l)).join('<br>')}</p>`;
    })
    .join('');
}

/**
 * Minuta elaborada com apoio de IA (fase 12, entrega 6): o texto revisado pela pessoa vai
 * congelado no pedido; o PDF sai com a marca "MINUTA", o aviso de apoio de IA e os registros
 * usados. Nada é assinado nem enviado.
 */
async function aiDraftHtml(
  client: PoolClient,
  r: ReportRequest,
  ctx: BuildContext,
): Promise<{ html: string; fileName: string }> {
  const org = await one<{ id: string | null }>(
    client,
    `select coalesce(
       (select organization_id from contracts.contracts where id = $1),
       (select id from core.organizations order by created_at limit 1)) as id`,
    [r.contract_id],
  );
  const { head, tz } = await organizationHead(client, org.id, ctx);
  const info: DocumentInfo = {
    title: r.title,
    subtitle: `Elaborado com apoio de IA · versão ${r.filters.draftVersion ?? 1} revisada por pessoa`,
    verificationCode: r.verification_code,
    issuedAt: ctx.now,
    issuedBy: await issuerName(client, r.created_by),
    timezone: tz,
    verifyPath: 'Inteligência > Relatórios > Conferir código',
    disclaimer:
      'Minuta elaborada com apoio de inteligência artificial a partir dos registros do sistema e revisada por quem a emitiu. Sem valor de documento assinado; o documento oficial é o assinado e publicado.',
    watermark: 'MINUTA',
  };
  const sources = (r.filters.sources ?? []).map((s) => esc(s.label));
  const body =
    `<div class="draft">${draftBodyHtml(r.filters.body ?? '')}</div>` +
    (sources.length
      ? section(
          'Registros do sistema usados na redação',
          `<ul>${sources.map((s) => `<li>${s}</li>`).join('')}</ul>`,
        )
      : '');
  return {
    html: documentHtml(head, info, body),
    fileName: `${slugOf(r.title)}-${r.verification_code}.pdf`,
  };
}

const slugOf = (title: string) =>
  title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);

/** Monta o HTML completo do relatório pedido. */
export async function buildReportHtml(
  client: PoolClient,
  r: ReportRequest,
  ctx: BuildContext,
): Promise<{ html: string; fileName: string }> {
  if (r.kind.startsWith('financeiro_')) return financeReportHtml(client, r, ctx);
  if (r.kind.startsWith('alteracoes_')) return changeReportHtml(client, r, ctx);
  if (r.kind.startsWith('atas_')) return priceRegistrationReportHtml(client, r, ctx);
  if (r.kind === 'minuta_documento') return draftHtml(client, r, ctx);
  if (r.kind === 'minuta_ia') return aiDraftHtml(client, r, ctx);
  if (r.kind in GENERAL_REPORT_KINDS) return generalReportHtml(client, r, ctx);
  const head = await contractHead(client, r.contract_id);
  const tz = head.timezone || 'America/Sao_Paulo';
  const issuer = await one<{ name: string } | undefined>(
    client,
    'select full_name as name from core.users where id = $1',
    [r.created_by],
  );
  const body =
    r.kind === 'inspecao'
      ? await inspectionBody(client, r, ctx, tz)
      : r.kind === 'ocorrencia'
        ? await occurrenceBody(client, r, ctx, tz)
        : r.kind === 'providencias'
          ? await actionsBody(client, r)
          : r.kind === 'fotografico'
            ? await photoBody(client, r, ctx, tz)
            : await consolidatedBody(client, r, tz);
  const period =
    r.period_start || r.period_end
      ? `Período: ${br(r.period_start)} a ${r.period_end ? br(r.period_end) : 'hoje'}`
      : undefined;
  const info: DocumentInfo = {
    title: r.title,
    subtitle: [`Contrato ${head.number} · ${head.supplier}`, period].filter(Boolean).join(' · '),
    verificationCode: r.verification_code,
    issuedAt: ctx.now,
    issuedBy: issuer?.name ?? 'usuário do sistema',
    timezone: tz,
  };
  const html = documentHtml(
    await letterhead(client, head, ctx),
    info,
    (await contractSection(client, r.contract_id, head)) + body,
  );
  const slug = r.title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return { html, fileName: `${slug}-${r.verification_code}.pdf` };
}
