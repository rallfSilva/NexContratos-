import {
  FINANCE_SETTINGS_DEFAULTS,
  financeSettingsSchema,
  type FinanceSettings,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { ProblemException } from '../../../common/problem/problem.exception';
import { dbConstraint } from '../inspection/shared';

export const FINANCE_READ = 'contracts:finance:read';

/**
 * Limites conferidos pelo banco (gatilhos da migração 0010), traduzidos em 422 com o campo
 * correspondente. A mensagem do banco já traz os valores envolvidos.
 */
const LIMITS: Record<string, string> = {
  commitment_movements_balance: 'amount',
  commitment_movements_total_annulment: 'amount',
  commitment_movements_reversal: 'reversesMovementId',
  commitment_movements_reversal_key: 'reversesMovementId',
  commitment_movements_initial_first: 'kind',
  commitments_supplier: 'contractId',
  commitments_year_check: 'issuedOn',
  commitments_expense_nature_format: 'expenseNature',
  invoice_measurements_attested: 'measurementId',
  invoice_measurements_measurement_limit: 'amount',
  invoice_measurements_invoice_limit: 'amount',
  invoices_attested_allocation: 'attestedAmount',
  invoices_attested_amount_check: 'attestedAmount',
  invoices_access_key_format: 'accessKey',
  invoices_amounts_check: 'grossAmount',
  invoices_dates_check: 'receivedOn',
  liquidations_invoice_attested: 'invoiceId',
  liquidations_commitment_balance: 'grossAmount',
  liquidations_invoice_balance: 'grossAmount',
  withholdings_limit: 'withholdings',
  payments_liquidation_balance: 'netAmount',
  payments_withheld_limit: 'withheldAmount',
  payments_bank_account: 'bankAccountId',
  glosas_invoice_liquidated: 'invoiceId',
  glosas_measurement_allocated: 'measurementId',
  glosas_reversal_check: 'reversalAmount',
  liquidations_amounts_check: 'deductionsAmount',
  withholdings_values_check: 'withholdings',
};

/** Recusas de estado que viram 409 (o registro não aceita o ato na situação atual). */
const STATES = new Set([
  'invoices_has_liquidation',
  'liquidations_has_payment',
  'withholdings_liquidation_registered',
  'payments_liquidation_registered',
]);

const DUPLICATES: Record<string, string> = {
  commitments_number_key: 'Já existe empenho com este número no exercício para a entidade.',
  invoices_number_key: 'Já existe nota deste fornecedor com o mesmo tipo, série e número.',
  invoices_access_key_key: 'Já existe nota com esta chave de acesso.',
  invoice_measurements_pair_key: 'A medição já está vinculada a esta nota.',
  commitment_items_item_key: 'O item já está vinculado ao empenho.',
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

/** Executa a gravação e traduz as recusas do banco do financeiro. */
export async function financeGuard<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const c = dbConstraint(error);
    if (!c) throw error;
    const message = dbMessage(error) ?? 'Operação recusada.';
    if (c in LIMITS) {
      throw new ProblemException('validation', 'Verifique os campos informados.', {
        errors: [{ field: LIMITS[c]!, message }],
      });
    }
    if (STATES.has(c)) throw new ProblemException('invalidState', message);
    if (c in DUPLICATES) throw new ProblemException('conflict', DUPLICATES[c]!);
    if (c.endsWith('_reason_required')) {
      throw new ProblemException('validation', 'Verifique os campos informados.', {
        errors: [{ field: 'reason', message: 'esta alteração exige uma justificativa nova' }],
      });
    }
    if (c.endsWith('_locked') || c.endsWith('_transition') || c.endsWith('_parent_locked')) {
      throw new ProblemException(
        'invalidState',
        'O registro não aceita essa mudança na situação atual.',
      );
    }
    throw error;
  }
}

/** Formata AAAA-MM-DD como DD/MM/AAAA. */
export const br = (d: string) => d.split('-').reverse().join('/');

/** Formata texto decimal como moeda brasileira, sem passar por Number. */
export function brl(value: string): string {
  const negative = value.startsWith('-');
  const [int = '0', frac = ''] = value.replace('-', '').split('.');
  const cents = (frac + '00').slice(0, 2);
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}R$ ${grouped},${cents}`;
}

/** Prazos e percentuais do órgão (`core.tenant_settings`, chave `contratos.financeiro`). */
export async function readFinanceSettings(tx: Transaction): Promise<FinanceSettings> {
  const { rows } = await tx.execute<{ value: unknown }>(sql`
    select value from core.tenant_settings where key = ${FINANCE_SETTINGS_KEY}`);
  const parsed = financeSettingsSchema.partial().safeParse(rows[0]?.value ?? {});
  return { ...FINANCE_SETTINGS_DEFAULTS, ...(parsed.success ? parsed.data : {}) };
}

export const FINANCE_SETTINGS_KEY = 'contratos.financeiro';

/** Data de exigibilidade da liquidação `l` (com a nota `i`) conforme a configuração do órgão. */
export const exigibility = (basis: FinanceSettings['queueBasis']) =>
  basis === 'atesto'
    ? sql`coalesce((i.attested_at at time zone coalesce(
        (select t.timezone from core.tenants t where t.id = i.tenant_id), 'America/Sao_Paulo'))::date,
        l.liquidated_on)`
    : sql`l.liquidated_on`;
