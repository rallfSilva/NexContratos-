'use client';

import { BIDDING_MODALITIES, PROCUREMENT_ORIGINS } from '@nexmind/contracts';
import { Button, Icon } from '@nexmind/ui';
import { DatePicker, Input, Select, Textarea } from '@nexmind/ui/next';
import { useActionState, useMemo, useState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

export interface OrgOption {
  id: string;
  name: string;
  units: { id: string; name: string; acronym: string | null }[];
}

export interface ContractFormInitial {
  id?: string;
  status?: string;
  organizationId?: string;
  managingUnitId?: string | null;
  supplierId?: string;
  number?: string;
  processNumber?: string | null;
  object?: string;
  categoryId?: string;
  procurementOrigin?: string;
  biddingModality?: string | null;
  version?: number;
  signedOn?: string | null;
  startsOn?: string;
  endsOn?: string;
  globalValue?: string;
  notes?: string | null;
  items?: ItemRow[];
}

interface ItemRow {
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
}

const EMPTY_ITEM: ItemRow = { description: '', unit: '', quantity: '', unitPrice: '' };
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v: string) => {
  const n = Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Cadastro e edição do contrato. Em rascunho todos os campos mudam; depois da aprovação, só
 * os acessórios (o resto vai por aditivo ou apostilamento) e o motivo é obrigatório.
 */
export function ContractForm({
  action,
  initial,
  orgs,
  suppliers,
  categories,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  initial: ContractFormInitial;
  orgs: OrgOption[];
  suppliers: { id: string; name: string; document: string }[];
  categories: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: keyof ContractFormInitial) =>
    state.values?.[k] ?? (initial[k] as string | null | undefined) ?? '';
  const err = (k: string) => state.fieldErrors?.[k];
  const locked = initial.status !== undefined && initial.status !== 'draft';

  const [orgId, setOrgId] = useState(v('organizationId') || orgs[0]?.id || '');
  const units = useMemo(() => orgs.find((o) => o.id === orgId)?.units ?? [], [orgs, orgId]);
  const [items, setItems] = useState<ItemRow[]>(() => {
    if (state.values?.items) {
      try {
        return JSON.parse(state.values.items) as ItemRow[];
      } catch {
        /* usa o inicial */
      }
    }
    return initial.items?.length ? initial.items : [];
  });
  const itemsTotal = items.reduce((t, i) => t + num(i.quantity) * num(i.unitPrice), 0);
  const setItem = (idx: number, patch: Partial<ItemRow>) =>
    setItems((rows) => rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <FormMessage message={state.message} />
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      {initial.status ? <input type="hidden" name="status" value={initial.status} /> : null}
      {initial.version ? (
        <input type="hidden" name="version" value={String(initial.version)} />
      ) : null}
      <input type="hidden" name="items" value={JSON.stringify(items)} />

      {locked ? (
        <p className="rounded-lg border border-info-line bg-info-soft px-3 py-2 text-sm text-info-fg">
          Contrato aprovado: partes, objeto, vigência, valor e itens só mudam por termo aditivo ou
          apostilamento. Aqui você ajusta os dados acessórios, informando o motivo.
        </p>
      ) : null}

      <fieldset className="grid gap-4 sm:grid-cols-2" disabled={pending}>
        <legend className="mb-2 text-base font-semibold text-heading">Partes</legend>
        <FormField
          label="Entidade contratante (CNPJ)"
          name="organizationId"
          required
          error={err('organizationId')}
        >
          <Select
            id="organizationId"
            name="organizationId"
            value={orgId}
            disabled={locked}
            onChange={(e) => setOrgId(e.target.value)}
          >
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Unidade gestora" name="managingUnitId" error={err('managingUnitId')}>
          <Select
            id="managingUnitId"
            name="managingUnitId"
            defaultValue={v('managingUnitId')}
            key={orgId}
            {...invalid('managingUnitId', err('managingUnitId'))}
          >
            <option value="">Não informada</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.acronym ? `${u.acronym} · ` : ''}
                {u.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="Fornecedor"
          name="supplierId"
          required
          error={err('supplierId')}
          className="space-y-1.5 sm:col-span-2"
        >
          <Select
            id="supplierId"
            name="supplierId"
            defaultValue={v('supplierId')}
            disabled={locked}
            {...invalid('supplierId', err('supplierId'))}
          >
            <option value="">Selecione</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.document})
              </option>
            ))}
          </Select>
        </FormField>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2" disabled={pending}>
        <legend className="mb-2 text-base font-semibold text-heading">
          Identificação e objeto
        </legend>
        <FormField
          label="Número do contrato"
          name="number"
          required
          error={err('number')}
          hint="Ex.: 015/2026"
        >
          <Input
            id="number"
            name="number"
            defaultValue={v('number')}
            disabled={locked}
            {...invalid('number', err('number'))}
          />
        </FormField>
        <FormField label="Número do processo" name="processNumber" error={err('processNumber')}>
          <Input id="processNumber" name="processNumber" defaultValue={v('processNumber')} />
        </FormField>
        <FormField
          label="Objeto"
          name="object"
          required
          error={err('object')}
          className="space-y-1.5 sm:col-span-2"
        >
          <Textarea
            id="object"
            name="object"
            defaultValue={v('object')}
            disabled={locked}
            {...invalid('object', err('object'))}
          />
        </FormField>
        <FormField label="Categoria" name="categoryId" required error={err('categoryId')}>
          <Select
            id="categoryId"
            name="categoryId"
            defaultValue={v('categoryId')}
            {...invalid('categoryId', err('categoryId'))}
          >
            <option value="">Selecione</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="Origem da contratação"
          name="procurementOrigin"
          required
          error={err('procurementOrigin')}
        >
          <Select
            id="procurementOrigin"
            name="procurementOrigin"
            defaultValue={v('procurementOrigin') || 'licitacao'}
          >
            {Object.entries(PROCUREMENT_ORIGINS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="Modalidade"
          name="biddingModality"
          error={err('biddingModality')}
          hint="Só para contratação por licitação"
        >
          <Select
            id="biddingModality"
            name="biddingModality"
            defaultValue={v('biddingModality') || (initial.id ? '' : 'pregao')}
            {...invalid('biddingModality', err('biddingModality'))}
          >
            <option value="">Não se aplica</option>
            {Object.entries(BIDDING_MODALITIES).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-4" disabled={pending}>
        <legend className="mb-2 text-base font-semibold text-heading">Vigência e valor</legend>
        <FormField label="Assinatura" name="signedOn" error={err('signedOn')}>
          <DatePicker id="signedOn" name="signedOn" defaultValue={v('signedOn')} />
        </FormField>
        <FormField label="Início da vigência" name="startsOn" required error={err('startsOn')}>
          <DatePicker
            id="startsOn"
            name="startsOn"
            defaultValue={v('startsOn')}
            disabled={locked}
            {...invalid('startsOn', err('startsOn'))}
          />
        </FormField>
        <FormField label="Fim da vigência" name="endsOn" required error={err('endsOn')}>
          <DatePicker
            id="endsOn"
            name="endsOn"
            defaultValue={v('endsOn')}
            disabled={locked}
            {...invalid('endsOn', err('endsOn'))}
          />
        </FormField>
        <FormField
          label="Valor global (R$)"
          name="globalValue"
          required
          error={err('globalValue')}
          hint="Ex.: 120.000,00"
        >
          <Input
            id="globalValue"
            name="globalValue"
            inputMode="decimal"
            defaultValue={v('globalValue')}
            disabled={locked}
            {...invalid('globalValue', err('globalValue'))}
          />
        </FormField>
      </fieldset>

      {!locked ? (
        <fieldset className="space-y-3" disabled={pending}>
          <legend className="text-base font-semibold text-heading">Itens</legend>
          {err('items') ? (
            <p className="text-xs font-medium text-critical-fg" role="alert">
              Revise os itens: {err('items')}
            </p>
          ) : null}
          {items.length === 0 ? (
            <p className="text-sm text-fg-muted">Nenhum item. Os itens são opcionais.</p>
          ) : (
            <div className="space-y-2">
              {items.map((it, idx) => (
                <div
                  key={idx}
                  className="grid items-end gap-2 rounded-lg border border-line p-3 sm:grid-cols-[1fr_8rem_8rem_9rem_auto]"
                >
                  <FormField label={`Item ${idx + 1}: descrição`} name={`item-${idx}-description`}>
                    <Input
                      id={`item-${idx}-description`}
                      value={it.description}
                      onChange={(e) => setItem(idx, { description: e.target.value })}
                    />
                  </FormField>
                  <FormField label={`Item ${idx + 1}: unidade`} name={`item-${idx}-unit`}>
                    <Input
                      id={`item-${idx}-unit`}
                      value={it.unit}
                      onChange={(e) => setItem(idx, { unit: e.target.value })}
                    />
                  </FormField>
                  <FormField label={`Item ${idx + 1}: quantidade`} name={`item-${idx}-quantity`}>
                    <Input
                      id={`item-${idx}-quantity`}
                      inputMode="decimal"
                      value={it.quantity}
                      onChange={(e) => setItem(idx, { quantity: e.target.value })}
                    />
                  </FormField>
                  <FormField label={`Item ${idx + 1}: preço unitário`} name={`item-${idx}-price`}>
                    <Input
                      id={`item-${idx}-price`}
                      inputMode="decimal"
                      value={it.unitPrice}
                      onChange={(e) => setItem(idx, { unitPrice: e.target.value })}
                    />
                  </FormField>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Remover item ${idx + 1}`}
                    onClick={() => setItems((rows) => rows.filter((_, i) => i !== idx))}
                  >
                    <Icon name="close" />
                  </Button>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setItems((rows) => [...rows, { ...EMPTY_ITEM }])}
            >
              Adicionar item
            </Button>
            {items.length > 0 ? (
              <p className="text-sm text-fg-muted" aria-live="polite">
                Soma dos itens:{' '}
                <strong className="tabular-nums text-fg">{brl.format(itemsTotal)}</strong>
              </p>
            ) : null}
          </div>
        </fieldset>
      ) : null}

      <fieldset className="grid gap-4" disabled={pending}>
        <FormField label="Observações" name="notes" error={err('notes')}>
          <Textarea id="notes" name="notes" defaultValue={v('notes')} />
        </FormField>
        {locked ? (
          <FormField label="Motivo da alteração" name="reason" required error={err('reason')}>
            <Textarea
              id="reason"
              name="reason"
              defaultValue={state.values?.reason ?? ''}
              {...invalid('reason', err('reason'))}
            />
          </FormField>
        ) : null}
      </fieldset>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Salvando…' : initial.id ? 'Salvar alterações' : 'Registrar rascunho'}
        </Button>
      </div>
    </form>
  );
}
