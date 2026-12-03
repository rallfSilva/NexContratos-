'use client';

import { useState } from 'react';
import { type DialogFieldKit, FormDialog } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const KINDS = {
  reforco: 'Reforço',
  anulacao_parcial: 'Anulação parcial',
  anulacao_total: 'Anulação total (anula todo o saldo disponível)',
  estorno: 'Estorno de um movimento lançado por engano',
};

function MovementFields({
  kit,
  today,
  reversible,
}: {
  kit: DialogFieldKit;
  today: string;
  reversible: Record<string, string>;
}) {
  const [kind, setKind] = useState(kit.v('kind', 'reforco'));
  const options = Object.keys(reversible).length
    ? KINDS
    : Object.fromEntries(Object.entries(KINDS).filter(([k]) => k !== 'estorno'));
  return (
    <>
      <div
        onChange={(e) => {
          const t = e.target as EventTarget & { name?: string; value?: string };
          if (t.name === 'kind' && t.value) setKind(t.value);
        }}
      >
        <KitSelect
          kit={kit}
          name="kind"
          label="Tipo de movimento"
          required
          initial="reforco"
          options={options}
        />
      </div>
      {kind === 'reforco' || kind === 'anulacao_parcial' ? (
        <KitInput kit={kit} name="amount" label="Valor (R$)" required hint="Ex.: 1.500,00" />
      ) : null}
      {kind === 'estorno' ? (
        <KitSelect
          kit={kit}
          name="reversesMovementId"
          label="Movimento estornado"
          required
          options={reversible}
        />
      ) : null}
      <KitInput kit={kit} name="movedOn" label="Data" type="date" required initial={today} />
      <KitInput kit={kit} name="documentNumber" label="Documento do sistema contábil" />
      <KitTextarea
        kit={kit}
        name="justification"
        label="Justificativa"
        required
        hint="Mínimo de 10 caracteres. Fica registrada no histórico do empenho."
      />
    </>
  );
}

/** Reforço, anulação ou estorno: o saldo do empenho muda só por movimento. */
export function MovementDialog({
  action,
  id,
  today,
  reversible,
}: {
  action: Action;
  id: string;
  today: string;
  reversible: Record<string, string>;
}) {
  return (
    <FormDialog
      action={action}
      title="Lançar movimento"
      description="Registre o movimento já feito no sistema contábil."
      triggerLabel="Lançar movimento"
      triggerVariant="primary"
      submitLabel="Lançar"
      hidden={{ id }}
    >
      {(kit) => <MovementFields kit={kit} today={today} reversible={reversible} />}
    </FormDialog>
  );
}
