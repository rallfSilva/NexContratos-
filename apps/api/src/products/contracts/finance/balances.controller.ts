import { ApiTags } from '@nestjs/swagger';
import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { FINANCE_DISCLAIMER, type ContractFinance } from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { FINANCE_READ, brl } from './shared';

/**
 * Saldos financeiros do contrato e quebra por exercício (fase 06, entrega 5). Tudo vem das
 * visões (`contract_financial_balances` e `commitment_balances`); nenhum saldo é gravado.
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class FinanceBalancesController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ContractAccess,
  ) {}

  @Get('contracts/:id/finance')
  @RequirePermission(FINANCE_READ)
  contractFinance(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ContractFinance> {
    return this.tenantDb.run(tenant, async (tx) => {
      const contract = await this.access.findVisible(tx, tenant, id);
      const { rows } = await tx.execute<Record<string, string | null>>(sql`
        select s.name as supplier_name,
          b.original_value::text as original_value, b.current_value::text as current_value,
          b.committed_amount::text as committed_amount, b.reinforcements::text as reinforcements,
          b.annulments::text as annulments, b.attested_amount::text as attested_amount,
          b.glosa_amount::text as glosa_amount, b.invoiced_amount::text as invoiced_amount,
          b.liquidated_amount::text as liquidated_amount,
          b.deductions_amount::text as deductions_amount,
          b.withheld_amount::text as withheld_amount, b.paid_amount::text as paid_amount,
          b.to_commit_amount::text as to_commit_amount,
          b.commitment_balance::text as commitment_balance,
          b.to_liquidate_amount::text as to_liquidate_amount,
          b.to_pay_amount::text as to_pay_amount, b.contract_balance::text as contract_balance,
          case when b.committed_amount > b.current_value then 's' end as over_committed,
          case when b.attested_amount - b.glosa_amount > b.current_value then 's' end
            as over_executed,
          (select max(v.effective_on)::text from contracts.contract_value_entries v
            where v.contract_id = c.id) as last_value_entry_on
        from contracts.contracts c
        join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
        join contracts.contract_financial_balances b on b.contract_id = c.id
        where c.id = ${id}`);
      const b = rows[0]!;
      const { rows: years } = await tx.execute<{
        year: number;
        commitments: number;
        committed: string;
        liquidated: string;
        paid: string;
        available: string;
        rp_processed: string;
        rp_unprocessed: string;
      }>(sql`
        select e.year, count(*)::int as commitments,
          sum(cb.committed_amount)::numeric(18, 2)::text as committed,
          sum(cb.liquidated_amount)::numeric(18, 2)::text as liquidated,
          sum(cb.paid_amount)::numeric(18, 2)::text as paid,
          sum(cb.available_amount)::numeric(18, 2)::text as available,
          (case when e.year < extract(year from current_date)
            then sum(cb.liquidated_amount - cb.paid_amount) else 0 end)::numeric(18, 2)::text
            as rp_processed,
          (case when e.year < extract(year from current_date)
            then sum(cb.available_amount) else 0 end)::numeric(18, 2)::text as rp_unprocessed
        from contracts.commitments e
        join contracts.commitment_balances cb on cb.commitment_id = e.id
        where e.contract_id = ${id}
        group by e.year
        order by e.year`);
      const warnings: string[] = [];
      if (b.over_committed) {
        warnings.push(
          `O empenhado (${brl(b.committed_amount!)}) passa do valor atualizado do contrato (${brl(b.current_value!)}).`,
        );
      }
      if (b.over_executed) {
        warnings.push(
          `O executado atestado, descontadas as glosas, passa do valor atualizado do contrato (${brl(b.current_value!)}).`,
        );
      }
      // O valor atualizado vem do livro de valores, alimentado pela formalização dos aditivos,
      // apostilas e reajustes (fase 07): o aviso provisório da fase 06 (D6) deixou de valer.
      const pending = await this.pendingInstruments(tx, id);
      if (pending > 0) {
        warnings.push(
          `Há ${pending} pedido(s) de alteração deferido(s) ainda sem instrumento formalizado; o valor atualizado só muda na formalização.`,
        );
      }
      return {
        contract: {
          id,
          number: contract.number,
          supplierName: b.supplier_name!,
          status: contract.status,
        },
        balance: {
          originalValue: b.original_value!,
          currentValue: b.current_value!,
          committedAmount: b.committed_amount!,
          reinforcements: b.reinforcements!,
          annulments: b.annulments!,
          attestedAmount: b.attested_amount!,
          glosaAmount: b.glosa_amount!,
          invoicedAmount: b.invoiced_amount!,
          liquidatedAmount: b.liquidated_amount!,
          deductionsAmount: b.deductions_amount!,
          withheldAmount: b.withheld_amount!,
          paidAmount: b.paid_amount!,
          toCommitAmount: b.to_commit_amount!,
          commitmentBalance: b.commitment_balance!,
          toLiquidateAmount: b.to_liquidate_amount!,
          toPayAmount: b.to_pay_amount!,
          contractBalance: b.contract_balance!,
        },
        years: years.map((y) => ({
          year: y.year,
          commitments: y.commitments,
          committedAmount: y.committed,
          liquidatedAmount: y.liquidated,
          paidAmount: y.paid,
          availableAmount: y.available,
          rpProcessedAmount: y.rp_processed,
          rpUnprocessedAmount: y.rp_unprocessed,
        })),
        lastValueEntryOn: b.last_value_entry_on ?? null,
        warnings,
        disclaimer: FINANCE_DISCLAIMER,
      };
    });
  }

  private async pendingInstruments(tx: Transaction, contractId: string): Promise<number> {
    const { rows } = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from contracts.contract_changes
      where contract_id = ${contractId}
        and status in ('deferida', 'deferida_parcialmente', 'em_formalizacao')`);
    return rows[0]!.n;
  }
}
