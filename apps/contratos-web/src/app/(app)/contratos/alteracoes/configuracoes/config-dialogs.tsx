'use client';

import { FileField } from '@/components/file-field';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export function IndexCreateDialog({ action }: { action: Action }) {
  return (
    <FormDialog
      action={action}
      title="Novo índice de reajuste"
      description="Os valores mensais são lançados depois, cada um com a fonte consultada."
      triggerLabel="Novo índice"
      triggerVariant="primary"
      submitLabel="Criar índice"
    >
      {(kit) => (
        <>
          <KitInput kit={kit} name="code" label="Código" required hint="Ex.: incc_di" />
          <KitInput kit={kit} name="name" label="Nome" required />
          <KitInput kit={kit} name="source" label="Instituição responsável" required />
          <KitInput kit={kit} name="sourceUrl" label="Endereço oficial" hint="https://…" />
          <KitInput
            kit={kit}
            name="sgsSeries"
            label="Série no SGS do Banco Central"
            hint="Opcional. Ex.: 433 (IPCA)."
          />
          <KitTextarea kit={kit} name="description" label="Descrição" />
        </>
      )}
    </FormDialog>
  );
}

/** Lança o valor de um mês ou, com `correcting`, corrige o vigente com motivo. */
export function IndexValueDialog({
  action,
  indexId,
  correcting,
}: {
  action: Action;
  indexId: string;
  correcting?: { id: string; month: string };
}) {
  return (
    <FormDialog
      action={action}
      title={
        correcting
          ? `Corrigir ${correcting.month.split('-').reverse().slice(1).join('/')}`
          : 'Lançar valor do mês'
      }
      description="Informe a variação do mês, o número-índice ou os dois. A fonte é obrigatória."
      triggerLabel={correcting ? 'Corrigir' : 'Lançar valor'}
      triggerVariant={correcting ? 'ghost' : 'primary'}
      submitLabel="Salvar"
      hidden={{ indexId, supersedesId: correcting?.id ?? '' }}
    >
      {(kit) => (
        <>
          <KitInput
            kit={kit}
            type="month"
            name="referenceMonth"
            label="Mês de referência"
            required
            initial={correcting?.month.slice(0, 7) ?? null}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <KitInput
              kit={kit}
              name="monthlyRate"
              label="Variação no mês (%)"
              hint="Ex.: 0,52 ou -0,10"
            />
            <KitInput kit={kit} name="indexNumber" label="Número-índice" />
          </div>
          <KitInput
            kit={kit}
            name="sourceReference"
            label="Fonte consultada"
            required
            hint="Publicação, tabela ou endereço oficial."
          />
          <FileField
            id={kit.id('arquivo')}
            label="Arquivo da fonte"
            error={kit.err('arquivo')}
            hint="Opcional. PDF, PNG ou JPEG de até 10 MB (cópia da publicação consultada)."
          />
          {correcting ? (
            <KitTextarea kit={kit} name="reason" label="Motivo da correção" required />
          ) : null}
        </>
      )}
    </FormDialog>
  );
}
