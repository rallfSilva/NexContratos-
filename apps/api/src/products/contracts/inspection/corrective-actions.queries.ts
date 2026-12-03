import type { ActionPriority, ActionStatus, CorrectiveActionSummary } from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';

export interface ActionRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  contract_number: string;
  occurrence_id: string | null;
  occurrence_number: number | null;
  occurrence_year: number | null;
  inspection_id: string | null;
  description: string;
  required_action: string;
  responsible_membership_id: string | null;
  responsible_name: string;
  due_on: string;
  priority: ActionPriority;
  status: ActionStatus;
  status_reason: string | null;
  completed_on: string | null;
  overdue: boolean;
  version: number;
}

export const ACTION_SELECT = sql`
  select a.id, a.contract_id, c.number as contract_number, a.occurrence_id,
    o.number as occurrence_number, o.year as occurrence_year, a.inspection_id, a.description,
    a.required_action, a.responsible_membership_id,
    coalesce(ru.full_name, a.responsible_name) as responsible_name, a.due_on::text as due_on,
    a.priority, a.status, a.status_reason, a.completed_on::text as completed_on, a.version,
    (a.status in ('pendente', 'em_andamento')
      and a.due_on < (now() at time zone 'America/Sao_Paulo')::date) as overdue
  from contracts.corrective_actions a
  join contracts.contracts c on c.tenant_id = a.tenant_id and c.id = a.contract_id
  left join contracts.contract_occurrences o on o.tenant_id = a.tenant_id and o.id = a.occurrence_id
  left join core.memberships rm on rm.tenant_id = a.tenant_id and rm.id = a.responsible_membership_id
  left join core.users ru on ru.id = rm.user_id`;

export const toAction = (r: ActionRow): CorrectiveActionSummary => ({
  id: r.id,
  contract: { id: r.contract_id, number: r.contract_number },
  occurrence:
    r.occurrence_id && r.occurrence_number !== null && r.occurrence_year !== null
      ? { id: r.occurrence_id, number: r.occurrence_number, year: r.occurrence_year }
      : null,
  inspectionId: r.inspection_id,
  description: r.description,
  requiredAction: r.required_action,
  responsible: { membershipId: r.responsible_membership_id, name: r.responsible_name },
  dueOn: r.due_on,
  priority: r.priority,
  status: r.status,
  statusReason: r.status_reason,
  completedOn: r.completed_on,
  overdue: r.overdue,
  version: r.version,
});

/** Providências que atendem ao filtro (`a` é a providência), pelo prazo. */
export async function listCorrectiveActions(
  tx: Transaction,
  where: SQL,
  limit = 500,
): Promise<CorrectiveActionSummary[]> {
  const { rows } = await tx.execute<ActionRow>(sql`
    ${ACTION_SELECT}
    where ${where}
    order by a.due_on, a.created_at
    limit ${limit}`);
  return rows.map(toAction);
}
