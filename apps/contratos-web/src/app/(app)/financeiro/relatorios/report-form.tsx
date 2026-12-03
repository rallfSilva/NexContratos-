'use client';

import { FINANCE_REPORT_KINDS } from '@nexmind/contracts';
import { Button, buttonClass, Field, inputClass } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** Um formulário para os dois formatos: o PDF é pedido; a planilha baixa na hora. */
export function FinanceReportForm({
  action,
  contracts,
  year,
}: {
  action: Action;
  contracts: Record<string, string>;
  year: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [values, setValues] = useState<Record<string, string>>({
    kind: 'financeiro_execucao',
    contractId: '',
    year,
    periodStart: '',
    periodEnd: '',
  });
  const v = (k: string) => state.values?.[k] ?? values[k] ?? '';
  const err = (k: string) => state.fieldErrors?.[k];
  const set = (k: string) => (e: { target: { value: string } }) =>
    setValues((s) => ({ ...s, [k]: e.target.value }));
  const xlsx = new URLSearchParams(
    Object.entries({
      kind: values.kind!,
      contractId: values.contractId!,
      year: values.year!,
      periodStart: values.periodStart!,
      periodEnd: values.periodEnd!,
    }).filter(([, x]) => x),
  );
  return (
    <form action={formAction} className="space-y-4 p-5" noValidate>
      <FormMessage message={state.message} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Relatório" htmlFor="r-kind">
          <select
            id="r-kind"
            name="kind"
            value={v('kind')}
            onChange={set('kind')}
            className={inputClass}
          >
            {Object.entries(FINANCE_REPORT_KINDS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Contrato" htmlFor="r-contractId" hint="Obrigatório no resumo do contrato.">
          <select
            id="r-contractId"
            name="contractId"
            value={v('contractId')}
            onChange={set('contractId')}
            aria-invalid={err('contractId') ? true : undefined}
            className={inputClass}
          >
            <option value="">Todos os contratos</option>
            {Object.entries(contracts).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          {err('contractId') ? <p className="text-sm text-critical">{err('contractId')}</p> : null}
        </Field>
        <Field label="Exercício" htmlFor="r-year">
          <input
            id="r-year"
            name="year"
            inputMode="numeric"
            value={v('year')}
            onChange={set('year')}
            className={inputClass}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Período: início" htmlFor="r-periodStart">
            <input
              id="r-periodStart"
              name="periodStart"
              type="date"
              value={v('periodStart')}
              onChange={set('periodStart')}
              className={inputClass}
            />
          </Field>
          <Field label="Período: fim" htmlFor="r-periodEnd">
            <input
              id="r-periodEnd"
              name="periodEnd"
              type="date"
              value={v('periodEnd')}
              onChange={set('periodEnd')}
              className={inputClass}
            />
          </Field>
        </div>
      </div>
      {err('periodEnd') ? <p className="text-sm text-critical">{err('periodEnd')}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <a href={`/financeiro/relatorios/planilha?${xlsx}`} className={buttonClass('secondary')}>
          Baixar planilha (XLSX)
        </a>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : 'Gerar PDF'}
        </Button>
      </div>
    </form>
  );
}
