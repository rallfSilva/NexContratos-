'use client';

import { INVOICE_KINDS } from '@nexmind/contracts';
import { Button, Field, inputClass } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FileField } from '@/components/file-field';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export interface InvoiceItemRow {
  key: string;
  contractItemId: string | null;
  label: string;
  description: string;
  quantity: string;
  unitPrice: string;
}

export interface InvoiceMeasurementRow {
  measurementId: string;
  label: string;
  /** Valor da medição ainda não alocado em outras notas. */
  available: string;
  amount: string;
}

const cell = 'block min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm';

/** Nota fiscal ou documento de cobrança, com as medições que ela cobra e os itens faturados. */
export function InvoiceForm({
  action,
  hidden,
  initial,
  items: initialItems,
  measurements: initialMeasurements,
  submitLabel,
  idempotent,
  currentFile,
}: {
  action: Action;
  hidden: Record<string, string>;
  initial: Record<string, string>;
  items: InvoiceItemRow[];
  measurements: InvoiceMeasurementRow[];
  submitLabel: string;
  idempotent?: boolean;
  /** Edição: a nota já tem arquivo; um novo envio o substitui. */
  currentFile?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [key] = useState(() => (idempotent ? crypto.randomUUID() : ''));
  const [items, setItems] = useState(initialItems);
  const [measurements, setMeasurements] = useState(initialMeasurements);
  const v = (name: string) => state.values?.[name] ?? initial[name] ?? '';
  const err = (name: string) => state.fieldErrors?.[name];
  const input = (
    name: string,
    label: string,
    opts: { type?: string; hint?: string; decimal?: boolean } = {},
  ) => (
    <Field
      key={name}
      label={label}
      htmlFor={`n-${name}`}
      {...(opts.hint ? { hint: opts.hint } : {})}
    >
      <input
        id={`n-${name}`}
        name={name}
        type={opts.type ?? 'text'}
        {...(opts.decimal ? { inputMode: 'decimal' as const } : {})}
        defaultValue={v(name)}
        aria-invalid={err(name) ? true : undefined}
        aria-describedby={err(name) ? `n-${name}-erro` : undefined}
        className={inputClass}
      />
      {err(name) ? (
        <p id={`n-${name}-erro`} className="text-sm text-critical" role="alert">
          {err(name)}
        </p>
      ) : null}
    </Field>
  );
  const setItem = (i: number, patch: Partial<InvoiceItemRow>) =>
    setItems((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <form action={formAction} className="space-y-5 p-5" noValidate>
      {Object.entries(hidden).map(([k, val]) => (
        <input key={k} type="hidden" name={k} value={val} />
      ))}
      {key ? <input type="hidden" name="idempotencyKey" value={key} /> : null}
      <input
        type="hidden"
        name="items"
        value={JSON.stringify(
          items.map(({ contractItemId, description, quantity, unitPrice }) => ({
            contractItemId,
            description,
            quantity,
            unitPrice,
          })),
        )}
      />
      <input
        type="hidden"
        name="measurements"
        value={JSON.stringify(
          measurements.map(({ measurementId, amount }) => ({ measurementId, amount })),
        )}
      />
      <FormMessage message={state.message} />

      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Tipo *" htmlFor="n-kind">
          <select id="n-kind" name="kind" defaultValue={v('kind') || 'nfse'} className={inputClass}>
            {Object.entries(INVOICE_KINDS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        {input('number', 'Número *')}
        {input('series', 'Série')}
        {input('competence', 'Competência', { type: 'month' })}
        {input('issuedOn', 'Emissão *', { type: 'date' })}
        {input('receivedOn', 'Recebimento *', { type: 'date' })}
        {input('periodStart', 'Início do período', { type: 'date' })}
        {input('periodEnd', 'Fim do período', { type: 'date' })}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {input('accessKey', 'Chave de acesso', { hint: '44 dígitos (NF-e) ou 50 (NFS-e)' })}
        {input('issuerTaxId', 'CNPJ ou CPF do emitente', {
          hint: 'Deve ser o do fornecedor do contrato; se não for, explique abaixo.',
        })}
      </div>
      {input('issuerMismatchReason', 'Justificativa para emitente diferente do fornecedor')}
      <div className="grid gap-4 sm:grid-cols-3">
        {input('grossAmount', 'Valor bruto (R$) *', { decimal: true, hint: 'Ex.: 10.000,00' })}
        {input('discountAmount', 'Descontos (R$)', { decimal: true })}
        {input('reportedWithholdingsAmount', 'Retenções destacadas na nota (R$)', {
          decimal: true,
        })}
      </div>

      {measurements.length > 0 ? (
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-fg">Medições cobradas</legend>
          <p className="text-sm text-fg-muted">
            Informe quanto desta nota cobra cada medição atestada. Com medição, o valor atestado da
            nota é a soma alocada.
          </p>
          {err('measurements') ? (
            <p className="text-sm text-critical">{err('measurements')}</p>
          ) : null}
          <ul className="space-y-2">
            {measurements.map((m, i) => (
              <li
                key={m.measurementId}
                className="grid items-center gap-2 sm:grid-cols-[1fr_12rem]"
              >
                <label htmlFor={`nm-${i}`} className="text-sm text-fg">
                  {m.label}
                  <span className="block text-xs text-fg-muted">Disponível {m.available}</span>
                </label>
                <input
                  id={`nm-${i}`}
                  inputMode="decimal"
                  className={inputClass}
                  value={m.amount}
                  onChange={(e) =>
                    setMeasurements((ms) =>
                      ms.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)),
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-fg">Itens faturados (opcional)</legend>
        <p className="text-sm text-fg-muted">
          Preencha a quantidade dos itens cobrados. Itens sem quantidade ficam de fora.
        </p>
        {err('items') ? <p className="text-sm text-critical">{err('items')}</p> : null}
        <ol className="space-y-3">
          {items.map((r, i) => (
            <li key={r.key} className="rounded-xl border border-line p-4">
              {r.contractItemId ? (
                <p className="mb-3 text-sm font-medium text-fg">{r.label}</p>
              ) : (
                <label className="mb-3 block text-sm">
                  <span className="mb-1 block text-fg-muted">Descrição do item {i + 1}</span>
                  <input
                    className={cell}
                    value={r.description}
                    onChange={(e) => setItem(i, { description: e.target.value })}
                  />
                </label>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">
                  <span className="mb-1 block text-fg-muted">
                    Quantidade<span className="sr-only"> do item {i + 1}</span>
                  </span>
                  <input
                    className={cell}
                    inputMode="decimal"
                    value={r.quantity}
                    onChange={(e) => setItem(i, { quantity: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-fg-muted">
                    Preço unitário (R$)<span className="sr-only"> do item {i + 1}</span>
                  </span>
                  <input
                    className={cell}
                    inputMode="decimal"
                    value={r.unitPrice}
                    onChange={(e) => setItem(i, { unitPrice: e.target.value })}
                  />
                </label>
              </div>
              {!r.contractItemId ? (
                <div className="mt-3 flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setItems((rs) => rs.filter((_, j) => j !== i))}
                  >
                    Remover item {i + 1}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            setItems((rs) => [
              ...rs,
              {
                key: crypto.randomUUID(),
                contractItemId: null,
                label: '',
                description: '',
                quantity: '',
                unitPrice: '',
              },
            ])
          }
        >
          Incluir item fora do contrato
        </Button>
      </fieldset>

      <FileField
        id="n-arquivo"
        label="Arquivo da nota (PDF, PNG ou JPEG até 10 MB)"
        error={err('arquivo')}
        hint={currentFile ? 'A nota já tem arquivo. Envie outro só para substituí-lo.' : undefined}
      />

      <Field label="Observações" htmlFor="n-description">
        <textarea
          id="n-description"
          name="description"
          rows={3}
          defaultValue={v('description')}
          className={inputClass}
        />
      </Field>

      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
