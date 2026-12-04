'use client';

import { WITHHOLDING_TAXES, type WithholdingType } from '@nexmind/contracts';
import { useState } from 'react';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import { FileField } from '@/components/file-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/**
 * Pagamento da liquidação. Se houver liquidação mais antiga da mesma entidade e fonte aguardando,
 * a quebra da ordem cronológica exige justificativa (art. 141 da Lei 14.133/2021).
 */
export function PaymentDialog({
  action,
  liquidationId,
  contractId,
  today,
  netAmount,
  withheldAmount,
  ahead,
  bankAccounts,
}: {
  action: Action;
  liquidationId: string;
  contractId: string;
  today: string;
  netAmount: string;
  withheldAmount: string;
  /** Liquidações à frente na fila; 0 quando esta é a próxima. */
  ahead: number;
  /** Contas do fornecedor do contrato (mascaradas), a principal primeiro. */
  bankAccounts: { id: string; label: string; isPrimary: boolean }[];
}) {
  const primary = bankAccounts.find((b) => b.isPrimary)?.id ?? '';
  const [key] = useState(() => crypto.randomUUID());
  return (
    <FormDialog
      action={action}
      title="Registrar pagamento"
      description={
        ahead > 0
          ? `Há ${ahead} liquidação(ões) mais antiga(s) aguardando pagamento na mesma entidade e fonte. Para pagar esta antes, justifique a quebra da ordem cronológica.`
          : 'Registre a ordem bancária já emitida no sistema contábil.'
      }
      triggerLabel="Registrar pagamento"
      triggerVariant="primary"
      submitLabel="Registrar pagamento"
      hidden={{ liquidationId, contractId, idempotencyKey: key }}
    >
      {(kit) => (
        <>
          <KitInput kit={kit} name="documentNumber" label="Ordem bancária" required />
          <KitInput
            kit={kit}
            name="paidOn"
            label="Data do pagamento"
            type="date"
            required
            initial={today}
          />
          <KitInput
            kit={kit}
            name="netAmount"
            label="Valor pago ao fornecedor (R$)"
            required
            initial={netAmount}
          />
          <KitInput
            kit={kit}
            name="withheldAmount"
            label="Retenções recolhidas (R$)"
            initial={withheldAmount}
          />
          <KitInput kit={kit} name="fundingSource" label="Fonte de recursos" />
          {bankAccounts.length > 0 ? (
            <KitSelect
              kit={kit}
              name="bankAccountId"
              label="Conta do fornecedor que recebeu"
              initial={primary}
              options={{
                '': 'Não informar',
                ...Object.fromEntries(bankAccounts.map((b) => [b.id, b.label])),
              }}
            />
          ) : (
            <p className="text-sm text-fg-muted">
              O fornecedor não tem conta bancária cadastrada. O pagamento pode ser registrado sem a
              conta, que pode ser incluída no cadastro do fornecedor.
            </p>
          )}
          <FileField
            id={kit.id('arquivo')}
            label="Comprovante (PDF, PNG ou JPEG até 10 MB)"
            error={kit.err('arquivo')}
          />
          {ahead > 0 ? (
            <KitTextarea
              kit={kit}
              name="outOfOrderReason"
              label="Justificativa da quebra da ordem cronológica"
              required
              hint="Mínimo de 10 caracteres. Fica no histórico e no relatório de pagamentos."
            />
          ) : null}
        </>
      )}
    </FormDialog>
  );
}

/** Retenção informada depois da liquidação. */
export function WithholdingDialog({
  action,
  id,
  today,
  types,
}: {
  action: Action;
  id: string;
  today: string;
  types: WithholdingType[];
}) {
  return (
    <FormDialog
      action={action}
      title="Incluir retenção"
      description="A API avisa quando base × alíquota não confere com o valor retido."
      triggerLabel="Incluir retenção"
      submitLabel="Incluir"
      hidden={{ id }}
    >
      {(kit) => (
        <>
          <KitSelect
            kit={kit}
            name="withholdingTypeId"
            label="Tipo"
            required
            options={Object.fromEntries(
              types
                .filter((t) => t.active)
                .map((t) => [t.id, `${t.name} (${WITHHOLDING_TAXES[t.tax]})`]),
            )}
          />
          <KitInput kit={kit} name="withheldOn" label="Data" type="date" required initial={today} />
          <KitInput kit={kit} name="baseAmount" label="Base (R$)" />
          <KitInput kit={kit} name="rate" label="Alíquota (%)" />
          <KitInput kit={kit} name="amount" label="Valor retido (R$)" required />
          <KitTextarea kit={kit} name="notes" label="Observação" />
        </>
      )}
    </FormDialog>
  );
}
