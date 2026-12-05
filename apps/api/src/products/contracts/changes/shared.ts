import type { ChangeTrack } from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { ProblemException } from '../../../common/problem/problem.exception';
import { dbConstraint } from '../inspection/shared';

export const CHANGE_READ = 'contracts:change:read';
export const CHANGE_REQUEST = 'contracts:change:request';
export const CHANGE_REVIEW = 'contracts:change:review';
export const CHANGE_DECIDE = 'contracts:change:decide';
export const CHANGE_FORMALIZE = 'contracts:change:formalize';
export const CHANGE_LIMIT_OVERRIDE = 'contracts:change:limit_override';
export const CHANGE_CONFIGURE = 'contracts:change:configure';

/** Permissão de instrução de cada trilha (quem conduz o processo no setor de contratos). */
export const TRACK_PERMISSION: Record<ChangeTrack, string> = {
  aditivo: 'contracts:amendment:manage',
  registro: 'contracts:amendment:manage',
  apostilamento: 'contracts:apostille:manage',
  reajuste: 'contracts:price_adjustment:manage',
  repactuacao: 'contracts:price_adjustment:manage',
  reequilibrio: 'contracts:rebalancing:manage',
};

/** Recusas do banco das alterações traduzidas em 422 (campo) ou 409 (situação). */
const FIELDS: Record<string, string> = {
  contract_changes_type_inactive: 'changeTypeId',
  contract_changes_type_locked: 'changeTypeId',
  contract_changes_events_period_check: 'eventsEndOn',
  contract_changes_texts_check: 'description',
  contract_changes_instrument_kind: 'instrumentId',
  contract_change_lines_term_check: 'lines',
  contract_change_lines_price_check: 'lines',
  contract_change_lines_quantity_check: 'lines',
  contract_change_lines_sign_check: 'lines',
  contract_change_lines_value_check: 'lines',
  contract_change_lines_item_fk: 'lines',
  contract_change_lines_commitment_fk: 'lines',
  contract_change_lines_cadastral_field_check: 'lines',
  contract_change_lines_cadastral_target_check: 'lines',
  contract_change_steps_text_check: 'text',
  contract_change_steps_opinion_check: 'opinionKind',
  contract_change_steps_document_fk: 'documentId',
  contract_change_steps_membership_fk: 'assignedMembershipId',
  contract_changes_org_unit_fk: 'orgUnitId',
};

const dbMessage = (error: unknown): string | undefined => {
  let e: unknown = error;
  while (e && typeof e === 'object') {
    const pg = e as { constraint?: string; message?: string; cause?: unknown };
    if (pg.constraint && pg.message) return pg.message;
    e = pg.cause;
  }
  return undefined;
};

/** Executa a gravação e traduz as recusas do banco. */
export async function changeGuard<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const c = dbConstraint(error);
    if (!c) throw error;
    const message = dbMessage(error) ?? 'Operação recusada.';
    if (c in FIELDS) {
      throw new ProblemException('validation', 'Verifique os campos informados.', {
        errors: [{ field: FIELDS[c]!, message }],
      });
    }
    if (
      c.endsWith('_locked') ||
      c.endsWith('_transition') ||
      c.endsWith('_parent_locked') ||
      c.endsWith('_state')
    ) {
      throw new ProblemException('invalidState', message);
    }
    throw error;
  }
}

/** Soma de dias a uma data AAAA-MM-DD, sem fuso. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const brDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/**
 * Preclusão lógica: prorrogação assinada depois do fato (data-base da convenção, na
 * repactuação, ou início dos eventos, no reequilíbrio) e antes do pedido indica aceite das
 * condições vigentes; e pedido feito depois do fim da vigência. Aviso, não bloqueio: a análise
 * jurídica decide.
 */
export async function preclusionWarning(
  tx: Transaction,
  contractId: string,
  from: string,
  requestedOn: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ signed_on: string | null; ends_on: string }>(sql`
    select (
      select max(i.signed_on)::text
      from contracts.contract_term_entries te
      join contracts.contract_instruments i on i.tenant_id = te.tenant_id and i.id = te.instrument_id
      where te.contract_id = ${contractId} and te.kind in ('prorrogacao', 'prorrogacao_automatica')
        and i.signed_on > ${from}::date and i.signed_on < ${requestedOn}::date
    ) as signed_on,
    (select ends_on::text from contracts.contracts where id = ${contractId}) as ends_on`);
  const r = rows[0];
  if (r?.signed_on) {
    return `Risco de preclusão: o contrato foi prorrogado em ${brDate(r.signed_on)}, depois do fato de ${brDate(from)} e antes do pedido. Registre a ressalva ou a análise jurídica antes da decisão.`;
  }
  if (r && requestedOn > r.ends_on) {
    return `Risco de preclusão: o pedido é posterior ao fim da vigência (${brDate(r.ends_on)}).`;
  }
  return null;
}
