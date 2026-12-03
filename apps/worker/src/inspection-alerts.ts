import type { Pool, PoolClient } from 'pg';
import { EXPIRED, type Recipient, deliver, milestoneFor, readSettings } from './alerts.js';

/**
 * Alertas da fiscalização (módulo contracts.inspection), dentro da rotina diária:
 *
 * - inspeção agendada para amanhã ou hoje: avisa o responsável;
 * - inspeção agendada que passou da data sem ser iniciada: avisa o responsável e o gestor;
 * - providência que vence em 3 dias, hoje ou já venceu: avisa o responsável (servidor) e o gestor;
 * - comunicação enviada cujo prazo de resposta passou: marca "prazo esgotado" e avisa quem enviou
 *   e o gestor.
 *
 * E, fora da rotina, a ocorrência crítica: assim que registrada, avisa todos os designados do
 * contrato (menos quem registrou). Cada aviso sai uma vez por marco e pessoa.
 */

export const ACTION_MILESTONES = [3];

const formatDate = (iso: string) => iso.split('-').reverse().join('/');
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function inspectionUpcomingText(
  i: { number: number; year: number; contract: string; date: string; time: string },
  days: number,
) {
  return {
    title: `Inspeção ${i.number}/${i.year} (contrato ${i.contract}) ${days === 0 ? 'hoje' : 'amanhã'}, ${formatDate(i.date)} às ${i.time}`,
    body: 'Confira o checklist e os documentos antes da visita. Se precisar mudar a data, reagende com justificativa.',
  };
}

export function inspectionOverdueText(i: {
  number: number;
  year: number;
  contract: string;
  date: string;
}) {
  return {
    title: `Inspeção ${i.number}/${i.year} (contrato ${i.contract}) não realizada em ${formatDate(i.date)}`,
    body: 'Inicie a inspeção, reagende com justificativa ou cancele com o motivo.',
  };
}

export function actionDueText(
  a: { contract: string; action: string; dueOn: string },
  days: number,
) {
  const what = a.action.length > 80 ? `${a.action.slice(0, 77)}...` : a.action;
  const title =
    days < 0
      ? `Providência vencida em ${formatDate(a.dueOn)} (contrato ${a.contract})`
      : days === 0
        ? `Providência vence hoje (contrato ${a.contract})`
        : `Providência vence em ${plural(days, 'dia', 'dias')} (contrato ${a.contract})`;
  return {
    title,
    body: `${what}. Registre a conclusão ou, se for o caso, a prorrogação com justificativa.`,
  };
}

export function responseDueText(c: {
  number: number;
  year: number;
  contract: string;
  recipient: string;
  dueOn: string;
}) {
  return {
    title: `Prazo de resposta esgotado: comunicação ${c.number}/${c.year} (contrato ${c.contract})`,
    body: `${c.recipient} não se manifestou até ${formatDate(c.dueOn)}. Avalie as próximas providências; se a resposta chegar, registre-a na comunicação.`,
  };
}

/** Designados com vínculo ativo no contrato (opcionalmente só alguns papéis). */
async function designated(
  client: PoolClient,
  contractId: string,
  today: string,
  roles: string[] | null,
): Promise<Recipient[]> {
  const { rows } = await client.query<Recipient>(
    `select distinct u.id as user_id, u.email
     from contracts.contract_designations d
     join core.memberships m on m.tenant_id = d.tenant_id and m.id = d.membership_id
     join core.users u on u.id = m.user_id
     where d.contract_id = $1 and d.revoked_at is null and d.starts_on <= $2::date
       and (d.ends_on is null or d.ends_on >= $2::date) and m.status = 'active'
       and ($3::text[] is null or d.role = any($3::text[]))`,
    [contractId, today, roles],
  );
  return rows;
}

async function membershipUser(
  client: PoolClient,
  membershipId: string | null,
): Promise<Recipient[]> {
  if (!membershipId) return [];
  const { rows } = await client.query<Recipient>(
    `select u.id as user_id, u.email from core.memberships m join core.users u on u.id = m.user_id
     where m.id = $1 and m.status = 'active'`,
    [membershipId],
  );
  return rows;
}

async function userRecipient(client: PoolClient, userId: string | null): Promise<Recipient[]> {
  if (!userId) return [];
  const { rows } = await client.query<Recipient>(
    `select u.id as user_id, u.email from core.memberships m join core.users u on u.id = m.user_id
     where m.user_id = $1 and m.status = 'active'`,
    [userId],
  );
  return rows;
}

const unique = (list: Recipient[]) => [...new Map(list.map((r) => [r.user_id, r])).values()];

export interface InspectionAlertResult {
  notifications: number;
  emails: number;
  expiredCommunications: number;
}

export async function runInspectionAlerts(
  client: PoolClient,
  tenantId: string,
  today: string,
  opts: { email: boolean; appUrl: string },
): Promise<InspectionAlertResult> {
  const out: InspectionAlertResult = { notifications: 0, emails: 0, expiredCommunications: 0 };
  const count = (r: { delivered: boolean; emailed: boolean }) => {
    if (r.delivered) out.notifications += 1;
    if (r.emailed) out.emails += 1;
  };
  const tz = (
    await client.query<{ tz: string }>(
      `select coalesce((select timezone from core.tenants where id = $1), 'America/Sao_Paulo') as tz`,
      [tenantId],
    )
  ).rows[0]!.tz;
  const send = async (
    recipients: Recipient[],
    a: Omit<Parameters<typeof deliver>[2], 'recipient' | 'email' | 'appUrl'>,
  ) => {
    for (const recipient of unique(recipients)) {
      count(
        await deliver(client, tenantId, {
          ...a,
          recipient,
          email: opts.email,
          appUrl: opts.appUrl,
        }),
      );
    }
  };

  // ------------------------------------------------------------ inspeções agendadas
  const inspections = await client.query<{
    id: string;
    number: number;
    year: number;
    contract_id: string;
    contract: string;
    date: string;
    time: string;
    days: number;
    responsible_membership_id: string;
  }>(
    `select i.id, i.number, i.year, i.contract_id, c.number as contract,
       (i.scheduled_start at time zone $2)::date::text as date,
       to_char(i.scheduled_start at time zone $2, 'HH24:MI') as time,
       ((i.scheduled_start at time zone $2)::date - $1::date)::int as days,
       i.responsible_membership_id
     from contracts.inspections i
     join contracts.contracts c on c.id = i.contract_id
     where i.status = 'agendada' and c.deleted_at is null
       and (i.scheduled_start at time zone $2)::date <= $1::date + 1`,
    [today, tz],
  );
  for (const i of inspections.rows) {
    const href = `/fiscalizacao/inspecoes/${i.id}`;
    const responsible = await membershipUser(client, i.responsible_membership_id);
    if (i.days >= 0) {
      await send(responsible, {
        kind: 'inspection_upcoming',
        entityId: i.id,
        milestone: i.days,
        type: 'contratos.inspecao_agendada',
        ...inspectionUpcomingText(i, i.days),
        href,
      });
    } else {
      const managers = await designated(client, i.contract_id, today, ['manager']);
      await send([...responsible, ...managers], {
        kind: 'inspection_overdue',
        entityId: i.id,
        milestone: EXPIRED,
        type: 'contratos.inspecao_atrasada',
        ...inspectionOverdueText(i),
        href,
      });
    }
  }

  // ------------------------------------------------------------ providências
  const actions = await client.query<{
    id: string;
    contract_id: string;
    contract: string;
    required_action: string;
    due_on: string;
    days: number;
    responsible_membership_id: string | null;
  }>(
    `select a.id, a.contract_id, c.number as contract, a.required_action,
       a.due_on::text as due_on, (a.due_on - $1::date)::int as days, a.responsible_membership_id
     from contracts.corrective_actions a
     join contracts.contracts c on c.id = a.contract_id
     where a.status in ('pendente', 'em_andamento') and c.deleted_at is null
       and a.due_on - $1::date <= $2`,
    [today, Math.max(...ACTION_MILESTONES)],
  );
  for (const a of actions.rows) {
    const milestone = milestoneFor(a.days, ACTION_MILESTONES);
    if (milestone === null) continue;
    const managers = await designated(client, a.contract_id, today, ['manager']);
    await send([...(await membershipUser(client, a.responsible_membership_id)), ...managers], {
      kind: 'corrective_action_due',
      entityId: a.id,
      milestone,
      type: a.days < 0 ? 'contratos.providencia_vencida' : 'contratos.providencia_vencimento',
      ...actionDueText(
        { contract: a.contract, action: a.required_action, dueOn: a.due_on },
        a.days,
      ),
      href: `/fiscalizacao/providencias/${a.id}`,
    });
  }

  // ------------------------------------------------------------ prazos de resposta
  const expired = await client.query<{
    id: string;
    number: number;
    year: number;
    contract_id: string;
    contract: string;
    recipient_name: string;
    response_due_on: string;
    sent_by: string | null;
  }>(
    `update contracts.occurrence_communications m
     set status = 'prazo_esgotado'
     from contracts.contracts c
     where c.id = m.contract_id and m.status in ('enviada', 'recebida')
       and m.response_due_on < $1::date
     returning m.id, m.number, m.year, m.contract_id, c.number as contract, m.recipient_name,
       m.response_due_on::text as response_due_on, m.sent_by`,
    [today],
  );
  out.expiredCommunications = expired.rowCount ?? 0;
  for (const m of expired.rows) {
    const managers = await designated(client, m.contract_id, today, ['manager']);
    await send([...(await userRecipient(client, m.sent_by)), ...managers], {
      kind: 'communication_response_due',
      entityId: m.id,
      milestone: EXPIRED,
      type: 'contratos.comunicacao_prazo_esgotado',
      ...responseDueText({
        number: m.number,
        year: m.year,
        contract: m.contract,
        recipient: m.recipient_name,
        dueOn: m.response_due_on,
      }),
      href: `/fiscalizacao/comunicacoes/${m.id}`,
    });
  }
  return out;
}

/**
 * Aviso imediato de ocorrência crítica (evento do outbox): todos os designados do contrato,
 * menos quem registrou. Idempotente pelo registro de entrega.
 */
export async function notifyCriticalOccurrence(
  pool: Pick<Pool, 'connect'>,
  job: { tenantId: string; occurrenceId: string; actorUserId: string | null; appUrl: string },
): Promise<{ notifications: number; emails: number }> {
  const client = await pool.connect();
  const out = { notifications: 0, emails: 0 };
  try {
    await client.query('begin');
    await client.query("select set_config('app.tenant_id', $1, true)", [job.tenantId]);
    const { rows } = await client.query<{
      id: string;
      number: number;
      year: number;
      contract_id: string;
      contract: string;
      description: string;
      severity: string;
      today: string;
    }>(
      `select o.id, o.number, o.year, o.contract_id, c.number as contract, o.description,
         o.severity, (now() at time zone coalesce(t.timezone, 'America/Sao_Paulo'))::date::text as today
       from contracts.contract_occurrences o
       join contracts.contracts c on c.id = o.contract_id
       join core.tenants t on t.id = o.tenant_id
       where o.id = $1`,
      [job.occurrenceId],
    );
    const o = rows[0];
    if (!o || o.severity !== 'critica') {
      await client.query('commit');
      return out;
    }
    const settings = await readSettings(client);
    const what = o.description.length > 200 ? `${o.description.slice(0, 197)}...` : o.description;
    for (const recipient of await designated(client, o.contract_id, o.today, null)) {
      if (recipient.user_id === job.actorUserId) continue;
      const r = await deliver(client, job.tenantId, {
        kind: 'critical_occurrence',
        entityId: o.id,
        milestone: 0,
        recipient,
        type: 'contratos.ocorrencia_critica',
        title: `Ocorrência crítica ${o.number}/${o.year} no contrato ${o.contract}`,
        body: what,
        href: `/fiscalizacao/ocorrencias/${o.id}`,
        email: settings.email,
        appUrl: job.appUrl.replace(/\/+$/, ''),
      });
      if (r.delivered) out.notifications += 1;
      if (r.emailed) out.emails += 1;
    }
    await client.query('commit');
    return out;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
