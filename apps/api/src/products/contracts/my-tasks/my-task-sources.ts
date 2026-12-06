import {
  CHANGE_OPEN_STATUSES,
  type MyTaskAssignment,
  type MyTaskPriority,
  type MyTaskSource,
  PR_REQUEST_OPEN,
  PR_WORKFLOW_STEPS,
  WORKFLOW_STEPS,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { AccessService } from '../../../core/access/access.service';
import type { PermissionScope, TenantRequestContext } from '../../../core/auth/auth.types';
import { CHANGE_DECIDE, CHANGE_READ, TRACK_PERMISSION } from '../changes/shared';
import { uuidList } from '../contract-access.service';
import { TODAY } from '../documents/document-query';
import { FINANCE_READ } from '../finance/shared';
import { PR_READ, PR_REQUEST_CREATE, PR_REQUEST_DECIDE } from '../price-registrations/shared';
import { WORKFLOW_READ } from '../workflows/workflow-engine.service';

/** Linha comum a todas as fontes (colunas em snake_case, como saem do SQL). */
export interface SourceRow extends Record<string, unknown> {
  id: string;
  title: string;
  contract_id: string | null;
  contract_number: string | null;
  stage_code: string | null;
  status: string;
  assignment: MyTaskAssignment;
  assignee_label: string;
  due_on: string | null;
  priority: MyTaskPriority;
  received_at: Date;
  waiting: boolean;
  returned: boolean;
  started: boolean;
  done: boolean;
  step_key: string;
  last_at: Date | null;
  last_by: string | null;
  last_text: string | null;
  href: string;
  /** Só no fluxo genérico: quem assumiu a tarefa. */
  claimed_membership_id?: string | null;
  claimed_name?: string | null;
}

export interface SourceContext {
  tx: Transaction;
  tenant: TenantRequestContext;
  perms: Set<string>;
  access: AccessService;
  /** Condição de visibilidade sobre `c` (contracts.contracts), ou null sem leitura de contrato. */
  contractWhere: SQL | null;
  limit: number;
  /** Restringe a uma pendência (para assumir). */
  onlyId?: string;
}

export interface TaskSource {
  source: MyTaskSource;
  module: string;
  /** Pode ler a fonte (além do módulo ativo). */
  readable: (ctx: SourceContext) => boolean;
  open: (ctx: SourceContext) => Promise<SourceRow[]>;
  done: (ctx: SourceContext) => Promise<SourceRow[]>;
  stageLabel: (row: SourceRow) => string;
}

// ---------------------------------------------------------------------------------------------
// Predicados

const DONE_SINCE = sql`(now() - interval '30 days')`;

function scopeSql(scope: PermissionScope | null, org: SQL, unit: SQL): SQL {
  if (!scope) return sql`false`;
  if (scope.unrestricted) return sql`true`;
  const parts: SQL[] = [];
  if (scope.organizationIds.length)
    parts.push(sql`${org} = any(${uuidList(scope.organizationIds)})`);
  if (scope.unitIds.length) parts.push(sql`${unit} = any(${uuidList(scope.unitIds)})`);
  return parts.length ? sql`(${sql.join(parts, sql` or `)})` : sql`false`;
}

/** O perfil (por código) está atribuído a quem está logado, vigente e alcançando entidade/unidade. */
function roleHeld(me: string, code: SQL, org: SQL, unit: SQL): SQL {
  return sql`exists (
    select 1 from core.user_roles ur join core.roles r on r.id = ur.role_id
    where ur.membership_id = ${me} and r.code = ${code}
      and (ur.valid_from is null or ur.valid_from <= ${TODAY})
      and (ur.valid_until is null or ur.valid_until >= ${TODAY})
      and ((ur.organization_id is null and ur.organizational_unit_id is null)
        or (ur.organizational_unit_id is null and ur.organization_id = ${org})
        or (ur.organizational_unit_id is not null and ${unit} is not null and (
          ur.organizational_unit_id = ${unit}
          or (ur.include_subunits and ${unit} in (select core.unit_subtree(ur.organizational_unit_id)))))))`;
}

/** Designação vigente de quem está logado no contrato (art. 117), opcionalmente por papel. */
function designated(me: string, contract: SQL, roles: string[] | null): SQL {
  const role = roles
    ? sql`and d.role in (${sql.join(
        roles.map((r) => sql`${r}`),
        sql`, `,
      )})`
    : sql``;
  return sql`exists (
    select 1 from contracts.contract_designations d
    where d.contract_id = ${contract} and d.membership_id = ${me} and d.revoked_at is null
      and d.starts_on <= ${TODAY} and (d.ends_on is null or d.ends_on >= ${TODAY}) ${role})`;
}

const list = (values: readonly string[]) =>
  sql`(${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )})`;

const only = (ctx: SourceContext, col: SQL) =>
  ctx.onlyId ? sql`and ${col} = ${ctx.onlyId}` : sql``;

async function scopes(ctx: SourceContext, codes: string[]) {
  const out: Record<string, PermissionScope | null> = {};
  for (const code of codes) {
    out[code] = await ctx.access.scopeFor(ctx.tx, ctx.tenant.membershipId, code);
  }
  return out;
}

const canReadContracts = (ctx: SourceContext) => ctx.contractWhere !== null;

// ---------------------------------------------------------------------------------------------
// Alterações contratuais (fase 07)

const changeSource: TaskSource = {
  source: 'alteracao',
  module: 'contracts.amendments',
  readable: (ctx) => ctx.perms.has(CHANGE_READ) && canReadContracts(ctx),
  stageLabel: (r) =>
    r.stage_code
      ? (WORKFLOW_STEPS[r.stage_code as keyof typeof WORKFLOW_STEPS] ?? r.stage_code)
      : 'Registro do pedido',
  async open(ctx) {
    const me = ctx.tenant.membershipId;
    const trackPerms = [...new Set(Object.values(TRACK_PERMISSION))];
    const s = await scopes(ctx, [CHANGE_DECIDE, ...trackPerms]);
    const org = sql`c.organization_id`;
    const unit = sql`c.managing_unit_id`;
    const track = sql.join(
      trackPerms.map(
        (p) =>
          sql`(ch.track in ${list(
            Object.entries(TRACK_PERMISSION)
              .filter(([, v]) => v === p)
              .map(([k]) => k),
          )} and ${scopeSql(s[p] ?? null, org, unit)})`,
      ),
      sql` or `,
    );
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select * from (
        select ch.id, 'Pedido de alteração ' || ch.number || '/' || ch.year as title,
          c.id as contract_id, c.number as contract_number, ch.current_step as stage_code,
          ch.status, ch.step_due_on::text as due_on, 'media' as priority,
          coalesce(st.created_at, ch.created_at) as received_at,
          ch.status = 'aguardando_documentos' as waiting,
          coalesce(st.action = 'devolucao', false) as returned,
          exists (select 1 from contracts.contract_change_steps x
            where x.change_id = ch.id and x.created_by = ${ctx.tenant.userId}
              and x.created_at > coalesce(st.created_at, ch.created_at)) as started,
          false as done,
          coalesce(ch.current_step, '') || ':' || coalesce(st.id::text, '') || ':' || ch.status
            as step_key,
          lst.created_at as last_at, lu.full_name as last_by, lst.text as last_text,
          '/contratos/alteracoes/' || ch.id as href,
          case
            when st.assigned_membership_id = ${me} then 'pessoa'
            when st.assigned_membership_id is not null then null
            when st.assigned_role_code is not null then
              case when ${roleHeld(me, sql`st.assigned_role_code`, org, unit)} then 'perfil' end
            when ch.current_step = 'analise_gestor' and ${designated(me, sql`c.id`, ['manager'])}
              then 'designacao'
            when ch.current_step = 'decisao' then
              case when ${scopeSql(s[CHANGE_DECIDE] ?? null, org, unit)} then 'perfil' end
            when ${track} then 'perfil'
          end as assignment,
          coalesce(au.full_name, r.name,
            case when ch.current_step = 'decisao' then 'Autoridade competente'
                 when ch.current_step = 'analise_gestor' then 'Gestor do contrato'
                 else 'Setor de contratos' end) as assignee_label
        from contracts.contract_changes ch
        join contracts.contracts c on c.tenant_id = ch.tenant_id and c.id = ch.contract_id
        left join lateral (
          select x.id, x.action, x.assigned_role_code, x.assigned_membership_id, x.created_at
          from contracts.contract_change_steps x
          where x.change_id = ch.id and x.action in ('encaminhamento', 'devolucao')
          order by x.created_at desc limit 1) st on true
        left join core.roles r on r.code = st.assigned_role_code
        left join core.memberships am on am.id = st.assigned_membership_id
        left join core.users au on au.id = am.user_id
        left join lateral (
          select x.created_at, x.created_by, x.text from contracts.contract_change_steps x
          where x.change_id = ch.id order by x.created_at desc limit 1) lst on true
        left join core.users lu on lu.id = lst.created_by
        where c.deleted_at is null and ch.status in ${list(CHANGE_OPEN_STATUSES)}
          and ${ctx.contractWhere!} ${only(ctx, sql`ch.id`)}
      ) x
      where x.assignment is not null
      order by x.due_on nulls last, x.received_at
      limit ${ctx.limit}`);
    return rows;
  },
  async done(ctx) {
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select ch.id, 'Pedido de alteração ' || ch.number || '/' || ch.year as title,
        c.id as contract_id, c.number as contract_number, my.step_code as stage_code, ch.status,
        null::text as due_on, 'media' as priority, my.created_at as received_at,
        false as waiting, false as returned, false as started, true as done, '' as step_key,
        my.created_at as last_at, u.full_name as last_by, my.text as last_text,
        '/contratos/alteracoes/' || ch.id as href, 'pessoa' as assignment, u.full_name as assignee_label
      from contracts.contract_changes ch
      join contracts.contracts c on c.tenant_id = ch.tenant_id and c.id = ch.contract_id
      join lateral (
        select x.step_code, x.created_at, x.text from contracts.contract_change_steps x
        where x.change_id = ch.id and x.created_by = ${ctx.tenant.userId}
          and x.created_at >= ${DONE_SINCE}
        order by x.created_at desc limit 1) my on true
      join core.users u on u.id = ${ctx.tenant.userId}
      where c.deleted_at is null and ${ctx.contractWhere!}
      order by my.created_at desc
      limit ${ctx.limit}`);
    return rows;
  },
};

// ---------------------------------------------------------------------------------------------
// Pedidos da ata (fase 08)

const prSource: TaskSource = {
  source: 'pedido_ata',
  module: 'contracts.price_registration',
  readable: (ctx) => ctx.perms.has(PR_READ),
  stageLabel: (r) =>
    r.stage_code
      ? (PR_WORKFLOW_STEPS[r.stage_code as keyof typeof PR_WORKFLOW_STEPS] ?? r.stage_code)
      : 'Registro do pedido',
  async open(ctx) {
    const me = ctx.tenant.membershipId;
    const s = await scopes(ctx, [PR_READ, PR_REQUEST_CREATE, PR_REQUEST_DECIDE]);
    const org = sql`pr.organization_id`;
    const unit = sql`pr.managing_unit_id`;
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select * from (
        select r.id, 'Pedido ' || r.number || '/' || r.year || ' da ata ' || pr.number || '/' || pr.year
            as title,
          null::uuid as contract_id, null::text as contract_number, r.current_step as stage_code,
          r.status, r.step_due_on::text as due_on, 'media' as priority,
          coalesce(st.created_at, r.created_at) as received_at,
          r.status in ('aguardando_gerenciador', 'aguardando_fornecedor') as waiting,
          coalesce(st.action = 'devolucao', false) as returned,
          exists (select 1 from contracts.price_registration_request_steps x
            where x.request_id = r.id and x.created_by = ${ctx.tenant.userId}
              and x.created_at > coalesce(st.created_at, r.created_at)) as started,
          false as done,
          coalesce(r.current_step, '') || ':' || coalesce(st.id::text, '') || ':' || r.status
            as step_key,
          lst.created_at as last_at, lu.full_name as last_by, lst.text as last_text,
          '/atas/procedimentos/' || r.id as href,
          case
            when r.status = 'rascunho' then
              case when r.created_by = ${ctx.tenant.userId} then 'pessoa' end
            when st.assigned_role_code is not null then
              case when ${roleHeld(me, sql`st.assigned_role_code`, org, unit)} then 'perfil' end
            when r.current_step = 'decisao' then
              case when ${scopeSql(s[PR_REQUEST_DECIDE] ?? null, org, unit)} then 'perfil' end
            when ${scopeSql(s[PR_REQUEST_CREATE] ?? null, org, unit)} then 'perfil'
          end as assignment,
          coalesce(ro.name,
            case when r.status = 'rascunho' then 'Quem registrou'
                 when r.current_step = 'decisao' then 'Autoridade competente'
                 else 'Setor de contratos' end) as assignee_label
        from contracts.price_registration_requests r
        join contracts.price_registrations pr
          on pr.tenant_id = r.tenant_id and pr.id = r.price_registration_id
        left join lateral (
          select x.id, x.action, x.assigned_role_code, x.created_at
          from contracts.price_registration_request_steps x
          where x.request_id = r.id and x.action in ('encaminhamento', 'devolucao')
          order by x.created_at desc limit 1) st on true
        left join core.roles ro on ro.code = st.assigned_role_code
        left join lateral (
          select x.created_at, x.created_by, x.text from contracts.price_registration_request_steps x
          where x.request_id = r.id order by x.created_at desc limit 1) lst on true
        left join core.users lu on lu.id = lst.created_by
        where pr.deleted_at is null and r.status in ${list(PR_REQUEST_OPEN)}
          and ${scopeSql(s[PR_READ] ?? null, org, unit)} ${only(ctx, sql`r.id`)}
      ) x
      where x.assignment is not null
      order by x.due_on nulls last, x.received_at
      limit ${ctx.limit}`);
    return rows;
  },
  async done(ctx) {
    const s = await scopes(ctx, [PR_READ]);
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select r.id, 'Pedido ' || r.number || '/' || r.year || ' da ata ' || pr.number || '/' || pr.year
          as title,
        null::uuid as contract_id, null::text as contract_number, my.step_code as stage_code,
        r.status, null::text as due_on, 'media' as priority, my.created_at as received_at,
        false as waiting, false as returned, false as started, true as done, '' as step_key,
        my.created_at as last_at, u.full_name as last_by, my.text as last_text,
        '/atas/procedimentos/' || r.id as href, 'pessoa' as assignment, u.full_name as assignee_label
      from contracts.price_registration_requests r
      join contracts.price_registrations pr
        on pr.tenant_id = r.tenant_id and pr.id = r.price_registration_id
      join lateral (
        select x.step_code, x.created_at, x.text from contracts.price_registration_request_steps x
        where x.request_id = r.id and x.created_by = ${ctx.tenant.userId}
          and x.created_at >= ${DONE_SINCE}
        order by x.created_at desc limit 1) my on true
      join core.users u on u.id = ${ctx.tenant.userId}
      where pr.deleted_at is null
        and ${scopeSql(s[PR_READ] ?? null, sql`pr.organization_id`, sql`pr.managing_unit_id`)}
      order by my.created_at desc
      limit ${ctx.limit}`);
    return rows;
  },
};

// ---------------------------------------------------------------------------------------------
// Notas fiscais (fase 06)

const INVOICE_CREATE = 'contracts:invoice:create';
const INVOICE_STAGES: Record<string, string> = {
  recebida: 'Conferência',
  em_conferencia: 'Conferência',
  aguardando_atesto: 'Atesto',
  aguardando_correcao: 'Correção pelo fornecedor',
  atestada: 'Atesto',
};
const INVOICE_TITLE = sql`'Nota ' || i.number || case when i.series <> '' then ' série ' || i.series else '' end`;

const invoiceSource: TaskSource = {
  source: 'nota_fiscal',
  module: 'contracts.finance',
  readable: (ctx) => ctx.perms.has(FINANCE_READ) && canReadContracts(ctx),
  stageLabel: (r) => INVOICE_STAGES[r.status] ?? r.status,
  async open(ctx) {
    const me = ctx.tenant.membershipId;
    const s = await scopes(ctx, [INVOICE_CREATE]);
    const office = scopeSql(
      s[INVOICE_CREATE] ?? null,
      sql`c.organization_id`,
      sql`c.managing_unit_id`,
    );
    const attest = ctx.perms.has('contracts:invoice:attest');
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select * from (
        select i.id, ${INVOICE_TITLE} as title, c.id as contract_id, c.number as contract_number,
          i.status as stage_code, i.status, null::text as due_on, 'media' as priority,
          case when i.status = 'recebida' then i.created_at else i.updated_at end as received_at,
          i.status = 'aguardando_correcao' as waiting, false as returned,
          i.status = 'em_conferencia' as started, false as done, i.status as step_key,
          i.updated_at as last_at, lu.full_name as last_by, i.status_reason as last_text,
          '/financeiro/notas/' || i.id as href,
          case
            when i.status = 'aguardando_atesto' then
              case when ${attest} and ${designated(me, sql`c.id`, null)} then 'designacao' end
            when ${office} then 'perfil'
          end as assignment,
          case when i.status = 'aguardando_atesto' then 'Gestor e fiscais do contrato'
               else 'Setor financeiro' end as assignee_label
        from contracts.invoices i
        join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
        left join core.users lu on lu.id = i.updated_by
        where c.deleted_at is null
          and i.status in ('recebida', 'em_conferencia', 'aguardando_atesto', 'aguardando_correcao')
          and ${ctx.contractWhere!} ${only(ctx, sql`i.id`)}
      ) x
      where x.assignment is not null
      order by x.received_at
      limit ${ctx.limit}`);
    return rows;
  },
  async done(ctx) {
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select i.id, ${INVOICE_TITLE} as title, c.id as contract_id, c.number as contract_number,
        'atestada' as stage_code, i.status, null::text as due_on, 'media' as priority,
        i.attested_at as received_at, false as waiting, false as returned, false as started,
        true as done, '' as step_key, i.attested_at as last_at, u.full_name as last_by,
        i.attest_opinion as last_text, '/financeiro/notas/' || i.id as href,
        'designacao' as assignment, u.full_name as assignee_label
      from contracts.invoices i
      join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
      join core.users u on u.id = i.attested_by
      where c.deleted_at is null and i.attested_by = ${ctx.tenant.userId}
        and i.attested_at >= ${DONE_SINCE} and ${ctx.contractWhere!}
      order by i.attested_at desc
      limit ${ctx.limit}`);
    return rows;
  },
};

// ---------------------------------------------------------------------------------------------
// Fiscalização (fase 05): comunicações, providências e inspeções

const INSPECTION_READ = 'contracts:inspection:read';
const COMMUNICATION_STAGES: Record<string, string> = {
  rascunho: 'Envio para aprovação',
  aguardando_aprovacao: 'Aprovação',
  aprovada: 'Envio ao destinatário',
  enviada: 'Resposta do destinatário',
  recebida: 'Resposta do destinatário',
  prazo_esgotado: 'Prazo de resposta esgotado',
  respondida: 'Resposta registrada',
};
const COMMUNICATION_TITLE = sql`'Comunicação ' || m.number || '/' || m.year || ' — ' || m.subject`;

const communicationSource: TaskSource = {
  source: 'comunicacao',
  module: 'contracts.inspection',
  readable: (ctx) => ctx.perms.has(INSPECTION_READ) && canReadContracts(ctx),
  stageLabel: (r) => COMMUNICATION_STAGES[r.status] ?? r.status,
  async open(ctx) {
    const me = ctx.tenant.membershipId;
    const draft = ctx.perms.has('contracts:communication:draft');
    const approve = ctx.perms.has('contracts:communication:approve');
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select * from (
        select m.id, ${COMMUNICATION_TITLE} as title, c.id as contract_id,
          c.number as contract_number, m.status as stage_code, m.status,
          case when m.status in ('enviada', 'recebida', 'prazo_esgotado')
            then m.response_due_on::text end as due_on,
          'media' as priority, m.updated_at as received_at,
          m.status in ('enviada', 'recebida') as waiting, false as returned, false as started,
          false as done, m.status as step_key,
          m.updated_at as last_at, lu.full_name as last_by, m.status_reason as last_text,
          '/fiscalizacao/comunicacoes/' || m.id as href,
          case
            when m.status = 'rascunho' then
              case when m.created_by = ${ctx.tenant.userId} then 'pessoa' end
            when m.status = 'aguardando_aprovacao' then
              case when ${approve} and ${designated(me, sql`c.id`, ['manager'])} then 'designacao' end
            when ${draft} and ${designated(me, sql`c.id`, null)} then 'designacao'
          end as assignment,
          case when m.status = 'rascunho' then 'Quem redigiu'
               when m.status = 'aguardando_aprovacao' then 'Gestor do contrato'
               else 'Gestor e fiscais do contrato' end as assignee_label
        from contracts.occurrence_communications m
        join contracts.contracts c on c.tenant_id = m.tenant_id and c.id = m.contract_id
        left join core.users lu on lu.id = m.updated_by
        where c.deleted_at is null
          and m.status in ('rascunho', 'aguardando_aprovacao', 'aprovada', 'enviada', 'recebida',
            'prazo_esgotado')
          and ${ctx.contractWhere!} ${only(ctx, sql`m.id`)}
      ) x
      where x.assignment is not null
      order by x.due_on nulls last, x.received_at
      limit ${ctx.limit}`);
    return rows;
  },
  async done(ctx) {
    const me = ctx.tenant.userId;
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select m.id, ${COMMUNICATION_TITLE} as title, c.id as contract_id,
        c.number as contract_number, m.status as stage_code, m.status, null::text as due_on,
        'media' as priority, x.at as received_at, false as waiting, false as returned,
        false as started, true as done, '' as step_key, x.at as last_at, u.full_name as last_by,
        null::text as last_text, '/fiscalizacao/comunicacoes/' || m.id as href,
        'designacao' as assignment, u.full_name as assignee_label
      from contracts.occurrence_communications m
      join contracts.contracts c on c.tenant_id = m.tenant_id and c.id = m.contract_id
      cross join lateral (select greatest(
        case when m.approved_by = ${me} then m.approved_at end,
        case when m.sent_by = ${me} then m.sent_at end,
        case when m.response_registered_by = ${me} then m.response_received_at end) as at) x
      join core.users u on u.id = ${me}
      where c.deleted_at is null and x.at >= ${DONE_SINCE} and ${ctx.contractWhere!}
      order by x.at desc
      limit ${ctx.limit}`);
    return rows;
  },
};

const ACTION_TITLE = sql`'Providência: ' || left(a.required_action, 120)`;

const correctiveActionSource: TaskSource = {
  source: 'providencia',
  module: 'contracts.inspection',
  readable: (ctx) => ctx.perms.has(INSPECTION_READ) && canReadContracts(ctx),
  stageLabel: (r) => (r.status === 'em_andamento' ? 'Em execução' : 'Execução'),
  async open(ctx) {
    const me = ctx.tenant.membershipId;
    const manage = ctx.perms.has('contracts:corrective_action:manage');
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select * from (
        select a.id, ${ACTION_TITLE} as title, c.id as contract_id, c.number as contract_number,
          a.status as stage_code, a.status, a.due_on::text as due_on, a.priority,
          a.created_at as received_at,
          a.responsible_membership_id is null as waiting, false as returned,
          a.status = 'em_andamento' as started, false as done, a.status as step_key,
          a.updated_at as last_at, lu.full_name as last_by, a.status_reason as last_text,
          '/fiscalizacao/providencias/' || a.id as href,
          case
            when a.responsible_membership_id = ${me} then 'pessoa'
            when a.responsible_membership_id is null and ${manage}
              and ${designated(me, sql`c.id`, null)} then 'designacao'
          end as assignment,
          coalesce(ru.full_name, a.responsible_name || ' (externo)', 'Gestor e fiscais do contrato')
            as assignee_label
        from contracts.corrective_actions a
        join contracts.contracts c on c.tenant_id = a.tenant_id and c.id = a.contract_id
        left join core.memberships rm on rm.id = a.responsible_membership_id
        left join core.users ru on ru.id = rm.user_id
        left join core.users lu on lu.id = a.updated_by
        where c.deleted_at is null and a.status in ('pendente', 'em_andamento')
          and ${ctx.contractWhere!} ${only(ctx, sql`a.id`)}
      ) x
      where x.assignment is not null
      order by x.due_on, x.received_at
      limit ${ctx.limit}`);
    return rows;
  },
  async done(ctx) {
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select a.id, ${ACTION_TITLE} as title, c.id as contract_id, c.number as contract_number,
        a.status as stage_code, a.status, a.due_on::text as due_on, a.priority,
        a.updated_at as received_at, false as waiting, false as returned, false as started,
        true as done, '' as step_key, a.updated_at as last_at, lu.full_name as last_by,
        a.status_reason as last_text, '/fiscalizacao/providencias/' || a.id as href,
        'pessoa' as assignment, lu.full_name as assignee_label
      from contracts.corrective_actions a
      join contracts.contracts c on c.tenant_id = a.tenant_id and c.id = a.contract_id
      left join core.users lu on lu.id = a.updated_by
      where c.deleted_at is null and a.status = 'concluida'
        and a.responsible_membership_id = ${ctx.tenant.membershipId}
        and a.updated_at >= ${DONE_SINCE} and ${ctx.contractWhere!}
      order by a.updated_at desc
      limit ${ctx.limit}`);
    return rows;
  },
};

const INSPECTION_TITLE = sql`'Inspeção ' || i.number || '/' || i.year || ': ' || left(i.objective, 120)`;

const inspectionSource: TaskSource = {
  source: 'inspecao',
  module: 'contracts.inspection',
  readable: (ctx) => ctx.perms.has(INSPECTION_READ) && canReadContracts(ctx),
  stageLabel: (r) => (r.status === 'em_andamento' ? 'Em execução' : 'Agendada'),
  async open(ctx) {
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select i.id, ${INSPECTION_TITLE} as title, c.id as contract_id, c.number as contract_number,
        i.status as stage_code, i.status,
        (coalesce(i.scheduled_end, i.scheduled_start) at time zone 'America/Sao_Paulo')::date::text
          as due_on,
        'media' as priority, i.created_at as received_at, false as waiting, false as returned,
        i.status = 'em_andamento' as started, false as done, i.status as step_key,
        i.updated_at as last_at, lu.full_name as last_by, i.status_reason as last_text,
        '/fiscalizacao/inspecoes/' || i.id as href, 'pessoa' as assignment,
        ru.full_name as assignee_label
      from contracts.inspections i
      join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
      join core.memberships rm on rm.id = i.responsible_membership_id
      join core.users ru on ru.id = rm.user_id
      left join core.users lu on lu.id = i.updated_by
      where c.deleted_at is null and i.status in ('agendada', 'em_andamento')
        and i.responsible_membership_id = ${ctx.tenant.membershipId}
        and ${ctx.contractWhere!} ${only(ctx, sql`i.id`)}
      order by i.scheduled_start
      limit ${ctx.limit}`);
    return rows;
  },
  async done(ctx) {
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select i.id, ${INSPECTION_TITLE} as title, c.id as contract_id, c.number as contract_number,
        i.status as stage_code, i.status, null::text as due_on, 'media' as priority,
        i.completed_at as received_at, false as waiting, false as returned, false as started,
        true as done, '' as step_key, i.completed_at as last_at, ru.full_name as last_by,
        i.result as last_text, '/fiscalizacao/inspecoes/' || i.id as href,
        'pessoa' as assignment, ru.full_name as assignee_label
      from contracts.inspections i
      join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
      join core.memberships rm on rm.id = i.responsible_membership_id
      join core.users ru on ru.id = rm.user_id
      where c.deleted_at is null and i.status = 'concluida'
        and i.responsible_membership_id = ${ctx.tenant.membershipId}
        and i.completed_at >= ${DONE_SINCE} and ${ctx.contractWhere!}
      order by i.completed_at desc
      limit ${ctx.limit}`);
    return rows;
  },
};

// ---------------------------------------------------------------------------------------------
// Fluxo genérico (fase 10, entrega 5)

const WF_TITLE = sql`wi.number || ' — ' || wi.title`;

const workflowSource: TaskSource = {
  source: 'fluxo',
  module: 'contracts.workflows',
  readable: (ctx) => ctx.perms.has(WORKFLOW_READ),
  stageLabel: (r) => r.stage_code ?? '',
  async open(ctx) {
    const me = ctx.tenant.membershipId;
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select t.id, ${WF_TITLE} as title, null::uuid as contract_id, null::text as contract_number,
        s.name as stage_code, t.status, t.due_on::text as due_on, 'media' as priority,
        t.created_at as received_at, t.status = 'aguardando_complementacao' as waiting,
        exists (select 1 from contracts.workflow_tasks p
          where p.instance_id = t.instance_id and p.id <> t.id and p.outcome = 'devolver'
            and p.decided_at = (select max(q.decided_at) from contracts.workflow_tasks q
              where q.instance_id = t.instance_id and q.id <> t.id)) as returned,
        t.status = 'em_andamento' as started, false as done, t.id::text as step_key,
        ev.created_at as last_at, eu.full_name as last_by, ev.justification as last_text,
        '/fluxos/processos/' || t.instance_id as href,
        case when t.assignee_membership_id = ${me} then 'pessoa' else t.assignee_type end
          as assignment,
        coalesce(au.full_name, r.name, ou.name, '') as assignee_label,
        t.claimed_by_membership_id as claimed_membership_id, cu.full_name as claimed_name
      from contracts.workflow_tasks t
      join contracts.workflow_instances wi on wi.tenant_id = t.tenant_id and wi.id = t.instance_id
      join contracts.workflow_stages s on s.tenant_id = t.tenant_id and s.id = t.stage_id
      left join core.memberships am on am.id = t.assignee_membership_id
      left join core.users au on au.id = am.user_id
      left join core.roles r on r.id = t.assignee_role_id
      left join core.organizational_units ou on ou.id = t.assignee_unit_id
      left join core.memberships cm on cm.id = t.claimed_by_membership_id
      left join core.users cu on cu.id = cm.user_id
      left join lateral (
        select e.created_at, e.actor_user_id, e.justification from contracts.workflow_events e
        where e.instance_id = t.instance_id order by e.created_at desc limit 1) ev on true
      left join core.users eu on eu.id = ev.actor_user_id
      where t.status in ('pendente', 'em_andamento', 'aguardando_complementacao')
        and wi.status in ('em_andamento', 'aguardando_complementacao')
        and (
          t.assignee_membership_id = ${me}
          or t.assignee_role_id in (
            select ur.role_id from core.user_roles ur
            where ur.membership_id = ${me}
              and (ur.valid_from is null or ur.valid_from <= ${TODAY})
              and (ur.valid_until is null or ur.valid_until >= ${TODAY}))
          or t.assignee_unit_id = (
            select m.organizational_unit_id from core.memberships m where m.id = ${me}))
        and (t.claimed_by_membership_id is null or t.claimed_by_membership_id = ${me})
        ${only(ctx, sql`t.id`)}
      order by t.due_on nulls last, t.created_at
      limit ${ctx.limit}`);
    return rows.map((r) => ({
      ...r,
      assignment: ((r.assignment as string) === 'iniciador'
        ? 'pessoa'
        : r.assignment) as MyTaskAssignment,
    }));
  },
  async done(ctx) {
    const { rows } = await ctx.tx.execute<SourceRow>(sql`
      select t.id, ${WF_TITLE} as title, null::uuid as contract_id, null::text as contract_number,
        s.name as stage_code, t.status, t.due_on::text as due_on, 'media' as priority,
        t.decided_at as received_at, false as waiting, false as returned, false as started,
        true as done, '' as step_key, t.decided_at as last_at, u.full_name as last_by,
        t.justification as last_text, '/fluxos/processos/' || t.instance_id as href,
        'pessoa' as assignment, u.full_name as assignee_label
      from contracts.workflow_tasks t
      join contracts.workflow_instances wi on wi.tenant_id = t.tenant_id and wi.id = t.instance_id
      join contracts.workflow_stages s on s.tenant_id = t.tenant_id and s.id = t.stage_id
      join core.users u on u.id = t.decided_by
      where t.decided_by_membership_id = ${ctx.tenant.membershipId}
        and t.decided_at >= ${DONE_SINCE}
      order by t.decided_at desc
      limit ${ctx.limit}`);
    return rows;
  },
};

export const TASK_SOURCES: TaskSource[] = [
  changeSource,
  prSource,
  invoiceSource,
  communicationSource,
  correctiveActionSource,
  inspectionSource,
  workflowSource,
];
