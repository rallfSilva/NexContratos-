'use client';

import { CENTER_REPORTS_WITH_CONTRACT, type CenterReportKind } from '@nexmind/contracts';
import { Button, buttonClass, Field, inputClass } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** Filtros de um relatório da central: PDF pela fila, planilha na hora ou salvar como modelo. */
export function CenterReportForm({
  kinds,
  initialKind,
  contracts,
  organizations,
  request,
  saveTemplate,
  canBuild,
}: {
  kinds: Record<string, string>;
  initialKind: string;
  contracts: Record<string, string>;
  organizations: Record<string, string>;
  request: Action;
  saveTemplate: Action;
  canBuild: boolean;
}) {
  const [state, requestAction, pending] = useActionState(request, {});
  const [saveState, saveAction, saving] = useActionState(saveTemplate, {});
  const [v, setV] = useState<Record<string, string>>({
    kind: initialKind,
    contractId: '',
    organizationId: '',
    periodStart: '',
    periodEnd: '',
    days: '',
  });
  const set = (k: string) => (e: { target: { value: string } }) =>
    setV((s) => ({ ...s, [k]: e.target.value }));
  const err = (k: string) => state.fieldErrors?.[k] ?? saveState.fieldErrors?.[k];
  const needsContract = CENTER_REPORTS_WITH_CONTRACT.includes(v.kind as CenterReportKind);
  const usesDays = ['contratos_a_vencer', 'tarefas_paradas'].includes(v.kind!);
  const qs = (format: string) =>
    new URLSearchParams(Object.entries({ ...v, format }).filter(([, x]) => x)).toString();
  const fields = (
    <>
      {Object.entries(v).map(([k, x]) => (
        <input key={k} type="hidden" name={k} value={x} />
      ))}
    </>
  );
  return (
    <div className="space-y-4 p-5">
      <FormMessage message={state.message ?? saveState.message} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Relatório" htmlFor="c-kind">
          <select id="c-kind" value={v.kind} onChange={set('kind')} className={inputClass}>
            {Object.entries(kinds).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label={needsContract ? 'Contrato (obrigatório)' : 'Contrato'} htmlFor="c-contract">
          <select
            id="c-contract"
            value={v.contractId}
            onChange={set('contractId')}
            className={inputClass}
          >
            <option value="">Todos no seu alcance</option>
            {Object.entries(contracts).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          {err('contractId') ? <p className="text-sm text-critical">{err('contractId')}</p> : null}
        </Field>
        <Field label="Entidade" htmlFor="c-org">
          <select
            id="c-org"
            value={v.organizationId}
            onChange={set('organizationId')}
            className={inputClass}
          >
            <option value="">Todas</option>
            {Object.entries(organizations).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Período: início" htmlFor="c-start">
          <input
            id="c-start"
            type="date"
            value={v.periodStart}
            onChange={set('periodStart')}
            className={inputClass}
          />
        </Field>
        <Field label="Período: fim" htmlFor="c-end">
          <input
            id="c-end"
            type="date"
            value={v.periodEnd}
            onChange={set('periodEnd')}
            className={inputClass}
          />
          {err('periodEnd') ? <p className="text-sm text-critical">{err('periodEnd')}</p> : null}
        </Field>
        {usesDays ? (
          <Field
            label={
              v.kind === 'tarefas_paradas' ? 'Parados há mais de (dias)' : 'Vencem em até (dias)'
            }
            htmlFor="c-days"
          >
            <input
              id="c-days"
              inputMode="numeric"
              value={v.days}
              onChange={set('days')}
              className={inputClass}
            />
          </Field>
        ) : null}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <a href={`/inteligencia/relatorios/exportar?${qs('csv')}`} className={buttonClass('ghost')}>
          Baixar CSV
        </a>
        <a
          href={`/inteligencia/relatorios/exportar?${qs('xlsx')}`}
          className={buttonClass('secondary')}
        >
          Baixar planilha (XLSX)
        </a>
        <form action={requestAction}>
          {fields}
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? 'Enviando…' : 'Gerar PDF'}
          </Button>
        </form>
      </div>
      {canBuild ? (
        <form
          action={saveAction}
          className="flex flex-wrap items-end justify-end gap-2 border-t border-line pt-4"
        >
          {fields}
          <Field label="Salvar estes filtros como modelo" htmlFor="c-tname">
            <input
              id="c-tname"
              name="templateName"
              placeholder="Nome do modelo"
              className={inputClass}
            />
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" name="shared" /> Compartilhar no órgão
          </label>
          <Button type="submit" variant="secondary" disabled={saving}>
            Salvar modelo
          </Button>
          {err('name') ? (
            <p className="w-full text-right text-sm text-critical">{err('name')}</p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
