import type { PoolClient } from 'pg';
import { type Recipient, deliver } from './alerts.js';
import { inScope } from './finance-alerts.js';

/**
 * Prazos do fluxo genérico (fase 10): tarefa vencida avisa quem está com ela (a pessoa, quem
 * assumiu ou, se ninguém assumiu, quem pode assumir); vencida há mais dias que o escalonamento da
 * etapa, avisa quem distribui tarefas na unidade do processo e fica registrada no histórico. Um
 * aviso por prazo e pessoa: prorrogar gera um prazo novo e, se vencer de novo, um aviso novo.
 */
const dateMark = (iso: string) => Number(iso.replace(/-/g, ''));
const formatDate = (iso: string) => iso.split('-').reverse().join('/');

export async function runWorkflowAlerts(
  client: PoolClient,
  tenantId: string,
  today: string,
  opts: { email: boolean; appUrl: string },
): Promise<{ notifications: number; emails: number; escalated: number }> {
  const out = { notifications: 0, emails: 0, escalated: 0 };
  const { rows } = await client.query<{
    id: string;
    instance_id: string;
    stage_id: string;
    number: string;
    title: string;
    stage: string;
    due_on: string;
    days_late: number;
    escalate_after_days: number;
    escalated: boolean;
    claimed_by: string | null;
    assignee_membership_id: string | null;
    assignee_role_id: string | null;
    assignee_unit_id: string | null;
    organization_id: string | null;
    unit_id: string | null;
  }>(
    `select t.id, t.instance_id, t.stage_id, w.number, w.title, s.name as stage,
       t.due_on::text, ($1::date - t.due_on)::int as days_late, s.escalate_after_days,
       t.escalated_at is not null as escalated, t.claimed_by_membership_id as claimed_by,
       t.assignee_membership_id, t.assignee_role_id, t.assignee_unit_id,
       ou.organization_id, w.organizational_unit_id as unit_id
     from contracts.workflow_tasks t
     join contracts.workflow_instances w on w.id = t.instance_id
     join contracts.workflow_stages s on s.id = t.stage_id
     left join core.organizational_units ou on ou.id = w.organizational_unit_id
     where t.status in ('pendente', 'em_andamento') and w.status = 'em_andamento'
       and t.due_on < $1::date
     order by t.due_on, t.id`,
    [today],
  );
  const send = async (
    recipients: Recipient[],
    a: {
      kind: 'workflow_task_overdue' | 'workflow_escalation';
      entityId: string;
      milestone: number;
      title: string;
      body: string;
      href: string;
      type: string;
    },
  ) => {
    for (const recipient of new Map(recipients.map((r) => [r.user_id, r])).values()) {
      const r = await deliver(client, tenantId, {
        ...a,
        recipient,
        email: opts.email,
        appUrl: opts.appUrl,
      });
      if (r.delivered) out.notifications += 1;
      if (r.emailed) out.emails += 1;
    }
  };
  for (const t of rows) {
    const holders = await client.query<Recipient>(
      `select distinct u.id as user_id, u.email
       from core.memberships m join core.users u on u.id = m.user_id
       where m.status = 'active' and (
         m.id = $1 or ($1 is null and (
           m.id = $2
           or m.organizational_unit_id = $4
           or exists (select 1 from core.user_roles ur where ur.membership_id = m.id
                      and ur.role_id = $3
                      and (ur.valid_until is null or ur.valid_until >= $5::date)))))`,
      [t.claimed_by, t.assignee_membership_id, t.assignee_role_id, t.assignee_unit_id, today],
    );
    const href = `/fluxos/processos/${t.instance_id}`;
    await send(holders.rows, {
      kind: 'workflow_task_overdue',
      entityId: t.id,
      milestone: dateMark(t.due_on),
      type: 'fluxos.tarefa_vencida',
      title: `Tarefa vencida em ${formatDate(t.due_on)}: ${t.stage} (${t.number})`,
      body: `O processo "${t.title}" aguarda a etapa ${t.stage}. Decida, encaminhe ou peça a prorrogação do prazo com a justificativa.`,
      href,
    });
    if (t.days_late < Math.max(1, t.escalate_after_days)) continue;
    const managers = t.organization_id
      ? await inScope(client, 'contracts:workflow:assign', today, t.organization_id, t.unit_id)
      : await inScope(
          client,
          'contracts:workflow:assign',
          today,
          '00000000-0000-0000-0000-000000000000',
          null,
        );
    await send(managers, {
      kind: 'workflow_escalation',
      entityId: t.id,
      milestone: dateMark(t.due_on),
      type: 'fluxos.escalonamento',
      title: `Processo parado há ${t.days_late} dias: ${t.number}, etapa ${t.stage}`,
      body: `A tarefa venceu em ${formatDate(t.due_on)} e segue sem decisão. Encaminhe, redistribua ou prorrogue o prazo.`,
      href,
    });
    if (!t.escalated) {
      await client.query(`update contracts.workflow_tasks set escalated_at = now() where id = $1`, [
        t.id,
      ]);
      await client.query(
        `insert into contracts.workflow_events (tenant_id, instance_id, task_id, stage_id, event_type,
           justification)
         values ($1, $2, $3, $4, 'escalonamento', $5)`,
        [
          tenantId,
          t.instance_id,
          t.id,
          t.stage_id,
          `Vencida há ${t.days_late} dias; avisado quem distribui tarefas na unidade.`,
        ],
      );
      out.escalated += 1;
    }
  }
  return out;
}
