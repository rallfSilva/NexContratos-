import type {
  CommunicationKind,
  CommunicationStatus,
  CommunicationSummary,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';

export interface CommunicationRow extends Record<string, unknown> {
  id: string;
  number: number;
  year: number;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  occurrence_id: string | null;
  occurrence_number: number | null;
  occurrence_year: number | null;
  kind: CommunicationKind;
  status: CommunicationStatus;
  recipient_name: string;
  subject: string;
  response_due_on: string | null;
  overdue: boolean;
  sent_at: Date | null;
  origin: 'orgao' | 'contratada';
}

export const COMMUNICATION_SELECT = sql`
  select m.id, m.number, m.year, m.contract_id, c.number as contract_number,
    s.name as supplier_name, m.occurrence_id, o.number as occurrence_number,
    o.year as occurrence_year, m.kind, m.status, m.recipient_name, m.subject,
    m.response_due_on::text as response_due_on, m.sent_at, m.origin,
    (m.status in ('enviada', 'recebida', 'prazo_esgotado') and m.response_due_on is not null
      and m.response_due_on < (now() at time zone 'America/Sao_Paulo')::date) as overdue
  from contracts.occurrence_communications m
  join contracts.contracts c on c.tenant_id = m.tenant_id and c.id = m.contract_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  left join contracts.contract_occurrences o on o.tenant_id = m.tenant_id and o.id = m.occurrence_id`;

export const toCommunication = (r: CommunicationRow): CommunicationSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
  occurrence:
    r.occurrence_id && r.occurrence_number !== null && r.occurrence_year !== null
      ? { id: r.occurrence_id, number: r.occurrence_number, year: r.occurrence_year }
      : null,
  kind: r.kind,
  status: r.status,
  recipientName: r.recipient_name,
  subject: r.subject,
  responseDueOn: r.response_due_on,
  overdue: r.overdue,
  sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
  origin: r.origin,
});

/** Comunicações que atendem ao filtro (`m` é a comunicação), da mais nova para a mais antiga. */
export async function listCommunications(
  tx: Transaction,
  where: SQL,
  limit = 500,
): Promise<CommunicationSummary[]> {
  const { rows } = await tx.execute<CommunicationRow>(sql`
    ${COMMUNICATION_SELECT}
    where ${where}
    order by m.year desc, m.number desc
    limit ${limit}`);
  return rows.map(toCommunication);
}
