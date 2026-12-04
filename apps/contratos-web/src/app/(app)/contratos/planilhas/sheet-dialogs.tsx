'use client';

import { COST_LINE_KINDS, COST_SHEET_VERSION_KINDS } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Input, Select, Textarea } from '@nexmind/ui/next';
import { useActionState, useState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const MONTHS: Record<string, string> = {
  '': 'Não informado',
  '1': 'Janeiro',
  '2': 'Fevereiro',
  '3': 'Março',
  '4': 'Abril',
  '5': 'Maio',
  '6': 'Junho',
  '7': 'Julho',
  '8': 'Agosto',
  '9': 'Setembro',
  '10': 'Outubro',
  '11': 'Novembro',
  '12': 'Dezembro',
};

export function CostSheetCreateDialog({
  action,
  contractId,
  items,
}: {
  action: Action;
  contractId: string;
  items: Record<string, string>;
}) {
  return (
    <FormDialog
      action={action}
      title="Nova planilha de custos"
      description="Uma planilha por categoria profissional, com os postos contratados."
      triggerLabel="Nova planilha"
      triggerVariant="primary"
      submitLabel="Criar planilha"
      hidden={{ contractId }}
    >
      {(kit) => (
        <>
          <KitInput kit={kit} name="category" label="Categoria profissional" required />
          <div className="grid gap-4 sm:grid-cols-2">
            <KitInput kit={kit} name="positions" label="Postos" required hint="Ex.: 12" />
            <KitInput kit={kit} name="cboCode" label="CBO" hint="Ex.: 5143-20" />
            <KitInput kit={kit} name="workload" label="Jornada" hint="Ex.: 44 horas semanais" />
            <KitSelect kit={kit} name="baseMonth" label="Data-base da categoria" options={MONTHS} />
          </div>
          <KitInput kit={kit} name="collectiveAgreement" label="Convenção ou acordo coletivo" />
          <KitInput kit={kit} name="agreementRegistration" label="Registro no Mediador (MTE)" />
          <KitSelect
            kit={kit}
            name="contractItemId"
            label="Item do contrato"
            hint="Com item, a repactuação muda o preço do item; sem item, lança valor."
            options={{ '': 'Sem item ligado', ...items }}
          />
        </>
      )}
    </FormDialog>
  );
}

export function CostVersionDialog({
  action,
  sheetId,
  versions,
  changes,
  today,
}: {
  action: Action;
  sheetId: string;
  versions: Record<string, string>;
  changes: Record<string, string>;
  today: string;
}) {
  const hasOriginal = Object.keys(versions).length > 0;
  return (
    <FormDialog
      action={action}
      title="Nova versão da planilha"
      description="A versão nasce em rascunho. Feche-a quando as rubricas estiverem conferidas."
      triggerLabel="Nova versão"
      submitLabel="Criar versão"
      hidden={{ sheetId }}
    >
      {(kit) => (
        <>
          <KitSelect
            kit={kit}
            name="kind"
            label="Tipo"
            required
            initial={hasOriginal ? 'proposta' : 'original'}
            options={COST_SHEET_VERSION_KINDS}
          />
          <KitSelect
            kit={kit}
            name="changeId"
            label="Pedido de repactuação ou reequilíbrio"
            hint="Obrigatório fora da versão original."
            options={{ '': 'Nenhum (versão original)', ...changes }}
          />
          <KitInput
            kit={kit}
            type="date"
            name="referenceDate"
            label="Data de referência"
            required
            initial={today}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <KitInput kit={kit} type="date" name="agreementValidFrom" label="Convenção vale de" />
            <KitInput kit={kit} type="date" name="agreementValidTo" label="Convenção vale até" />
          </div>
          {hasOriginal ? (
            <KitSelect
              kit={kit}
              name="copyFromVersionId"
              label="Copiar rubricas de"
              options={{ '': 'Começar sem rubricas', ...versions }}
              initial={Object.keys(versions).at(-1) ?? ''}
            />
          ) : null}
          <KitTextarea kit={kit} name="notes" label="Observações" />
        </>
      )}
    </FormDialog>
  );
}

export interface CostLineDraft {
  module: string;
  component: string;
  kind: string;
  amount: string;
  percentage: string;
  baseNote: string;
}

const blankLine = (module = ''): CostLineDraft => ({
  module,
  component: '',
  kind: 'salario',
  amount: '',
  percentage: '',
  baseNote: '',
});

/** Editor das rubricas de uma versão em rascunho (valores mensais por posto). */
export function CostLinesEditor({
  action,
  id,
  initial,
  initialLines,
}: {
  action: Action;
  id: string;
  initial: Record<string, string>;
  initialLines: CostLineDraft[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [lines, setLines] = useState<CostLineDraft[]>(
    initialLines.length ? initialLines : [blankLine('Módulo 1 - Remuneração')],
  );
  const err = (k: string) => state.fieldErrors?.[k];
  const v = (k: string) => state.values?.[k] ?? initial[k] ?? '';
  const set = (i: number, patch: Partial<CostLineDraft>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce(
    (s, l) => s + (Number(l.amount.replace(/\./g, '').replace(',', '.')) || 0),
    0,
  );
  return (
    <form action={formAction} className="space-y-4 p-5" noValidate>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      <FormMessage message={state.message} />
      <div className="grid gap-4 sm:grid-cols-3">
        {(
          [
            ['referenceDate', 'Data de referência'],
            ['agreementValidFrom', 'Convenção vale de'],
            ['agreementValidTo', 'Convenção vale até'],
          ] as const
        ).map(([k, label]) => (
          <FormField key={k} label={label} name={`v-${k}`} error={err(k)}>
            <Input
              id={`v-${k}`}
              name={k}
              type="date"
              defaultValue={v(k)}
              {...invalid(`v-${k}`, err(k))}
            />
          </FormField>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] text-sm">
          <caption className="sr-only">Rubricas da versão</caption>
          <thead>
            <tr className="text-left text-xs uppercase text-fg-muted">
              <th className="p-2">Módulo</th>
              <th className="p-2">Rubrica</th>
              <th className="p-2">Tipo</th>
              <th className="p-2 text-right">Valor por posto (R$)</th>
              <th className="p-2 text-right">%</th>
              <th className="p-2">Base</th>
              <th className="p-2">
                <span className="sr-only">Remover</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="align-top">
                <td className="p-1">
                  <Input
                    aria-label={`Módulo da rubrica ${i + 1}`}
                    value={l.module}
                    onChange={(e) => set(i, { module: e.target.value })}
                    {...invalid(`l${i}m`, err(`line.${i}.module`))}
                  />
                </td>
                <td className="p-1">
                  <Input
                    aria-label={`Rubrica ${i + 1}`}
                    value={l.component}
                    onChange={(e) => set(i, { component: e.target.value })}
                    {...invalid(`l${i}c`, err(`line.${i}.component`))}
                  />
                </td>
                <td className="p-1">
                  <Select
                    aria-label={`Tipo da rubrica ${i + 1}`}
                    value={l.kind}
                    onChange={(e) => set(i, { kind: e.target.value })}
                  >
                    {Object.entries(COST_LINE_KINDS).map(([k, lb]) => (
                      <option key={k} value={k}>
                        {lb}
                      </option>
                    ))}
                  </Select>
                </td>
                <td className="p-1">
                  <Input
                    aria-label={`Valor da rubrica ${i + 1}`}
                    inputMode="decimal"
                    className="text-right"
                    value={l.amount}
                    onChange={(e) => set(i, { amount: e.target.value })}
                    {...invalid(`l${i}a`, err(`line.${i}.amount`))}
                  />
                </td>
                <td className="p-1">
                  <Input
                    aria-label={`Percentual da rubrica ${i + 1}`}
                    inputMode="decimal"
                    className="w-20 text-right"
                    value={l.percentage}
                    onChange={(e) => set(i, { percentage: e.target.value })}
                  />
                </td>
                <td className="p-1">
                  <Input
                    aria-label={`Base da rubrica ${i + 1}`}
                    value={l.baseNote}
                    onChange={(e) => set(i, { baseNote: e.target.value })}
                  />
                </td>
                <td className="p-1">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                  >
                    Remover
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {Object.keys(state.fieldErrors ?? {}).some((k) => k.startsWith('line.') || k === 'lines') ? (
        <ul role="alert" className="list-disc pl-5 text-sm text-critical-fg">
          {Object.entries(state.fieldErrors ?? {})
            .filter(([k]) => k.startsWith('line.') || k === 'lines')
            .map(([k, m]) => (
              <li key={k}>
                {k.startsWith('line.') ? `Rubrica ${Number(k.split('.')[1]) + 1}: ` : ''}
                {m}
              </li>
            ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          type="button"
          variant="secondary"
          onClick={() => setLines((ls) => [...ls, blankLine(ls.at(-1)?.module ?? '')])}
        >
          Incluir rubrica
        </Button>
        <p className="text-sm">
          Total por posto:{' '}
          <strong className="tabular-nums">
            {total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
          </strong>
        </p>
      </div>
      <FormField label="Observações" name="v-notes" error={err('notes')}>
        <Textarea id="v-notes" name="notes" rows={2} defaultValue={v('notes')} />
      </FormField>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : 'Salvar rubricas'}
        </Button>
      </div>
    </form>
  );
}
