'use client';

import {
  BIDDING_MODALITIES,
  EXTENSION_POSSIBILITIES,
  INSTRUMENT_TYPES,
  LEGAL_REGIMES,
  PROCUREMENT_ORIGINS,
  TERM_UNITS,
  VALIDITY_REGIMES,
} from '@nexmind/contracts';
import { Button, Icon } from '@nexmind/ui';
import { DatePicker, Input, Select, Textarea } from '@nexmind/ui/next';
import {
  type ReactNode,
  startTransition,
  useActionState,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

export interface OrgOption {
  id: string;
  name: string;
  units: { id: string; name: string; acronym: string | null }[];
}

export interface RepresentativeOption {
  id: string;
  name: string;
  jobTitle: string | null;
}

export interface ItemRow {
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
}

/** Valores iniciais (edição) com os nomes dos campos da API. */
export type ContractFormInitial = Record<string, unknown> & {
  id?: string;
  status?: string;
  version?: number;
  items?: ItemRow[];
  characteristicIds?: string[];
  representatives?: RepresentativeOption[];
};

const EMPTY_ITEM: ItemRow = { description: '', unit: '', quantity: '', unitPrice: '' };
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v: string) => {
  const n = Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);
  return Number.isFinite(n) ? n : 0;
};

/** Campos que só mudam por aditivo ou apostilamento depois da aprovação. */
const LOCKED = new Set([
  'organizationId',
  'supplierId',
  'number',
  'year',
  'object',
  'startsOn',
  'endsOn',
  'globalValue',
  'items',
]);

const STEPS = [
  {
    key: 'identificacao',
    title: 'Identificação',
    fields: [
      'number',
      'year',
      'instrumentType',
      'instrumentNumber',
      'processNumber',
      'procurementNumber',
      'object',
      'objectDetails',
      'categoryId',
      'characteristicIds',
    ],
  },
  {
    key: 'origem',
    title: 'Origem e fundamento',
    fields: [
      'procurementOrigin',
      'biddingModality',
      'biddingNumber',
      'biddingYear',
      'legalRegime',
      'legalBasis',
      'legalArticle',
      'legalItem',
      'pncpControlNumber',
      'pncpUrl',
      'pncpPurchaseCnpj',
      'pncpPurchaseYear',
      'pncpPurchaseSequence',
      'pncpAtaSequence',
    ],
  },
  {
    key: 'partes',
    title: 'Partes',
    fields: ['organizationId', 'managingUnitId', 'supplierId', 'supplierRepresentativeId'],
  },
  {
    key: 'valores',
    title: 'Valores e vigência',
    fields: [
      'globalValue',
      'estimatedValue',
      'currency',
      'baseDate',
      'financialNotes',
      'signedOn',
      'publishedOn',
      'startsOn',
      'endsOn',
      'executionStartsOn',
      'expectedEndOn',
      'termQuantity',
      'termUnit',
      'validityRegime',
      'extensionPossibility',
      'termNotes',
    ],
  },
  { key: 'itens', title: 'Itens', fields: ['items'] },
  { key: 'revisao', title: 'Revisão', fields: ['notes', 'reason'] },
] as const;

const options = (o: Record<string, string>) =>
  Object.entries(o).map(([k, label]) => (
    <option key={k} value={k}>
      {label}
    </option>
  ));

/**
 * Cadastro e edição do contrato em etapas. Todas as etapas ficam no mesmo formulário (nada se
 * perde ao navegar); a API valida tudo no envio e o formulário abre a etapa do primeiro erro.
 * Depois da aprovação, partes, objeto, vigência, valor e itens ficam travados (aditivo ou
 * apostilamento) e o motivo é obrigatório.
 */
export function ContractForm({
  action,
  initial,
  orgs,
  suppliers,
  categories,
  characteristics,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  initial: ContractFormInitial;
  orgs: OrgOption[];
  suppliers: { id: string; name: string; document: string }[];
  categories: { id: string; name: string }[];
  characteristics: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: string): string =>
    state.values?.[k] ?? (initial[k] as string | null | undefined) ?? '';
  const err = (k: string) => state.fieldErrors?.[k];
  const locked = initial.status !== undefined && initial.status !== 'draft';
  const isLocked = (k: string) => locked && LOCKED.has(k);
  const steps = STEPS.filter((s) => !(locked && s.key === 'itens'));

  const [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  // Depois de um envio recusado, abre a etapa do primeiro campo com erro (ajuste no render,
  // sem efeito: a resposta da ação é um novo `state`).
  const [seenState, setSeenState] = useState(state);
  if (seenState !== state) {
    setSeenState(state);
    const fields = Object.keys(state.fieldErrors ?? {});
    const idx = steps.findIndex((s) => s.fields.some((f) => fields.includes(f)));
    if (idx >= 0) setStep(idx);
  }
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) heading.current?.focus();
    mounted.current = true;
  }, [step]);

  const [orgId, setOrgId] = useState(v('organizationId') || orgs[0]?.id || '');
  const units = useMemo(() => orgs.find((o) => o.id === orgId)?.units ?? [], [orgs, orgId]);
  const [origin, setOrigin] = useState(v('procurementOrigin') || 'licitacao');
  const [supplierId, setSupplierId] = useState(v('supplierId'));
  const [reps, setReps] = useState<RepresentativeOption[]>(initial.representatives ?? []);
  const latestSupplier = useRef(supplierId);
  /** Troca o fornecedor e carrega os representantes dele (ignora respostas atrasadas). */
  const changeSupplier = (id: string) => {
    setSupplierId(id);
    setReps([]);
    latestSupplier.current = id;
    if (!id) return;
    fetch(`/contratos/fornecedores/${id}/representantes`)
      .then((r) => (r.ok ? (r.json() as Promise<{ items: RepresentativeOption[] }>) : null))
      .then((d) => {
        if (latestSupplier.current === id) setReps(d?.items ?? []);
      })
      .catch(() => undefined);
  };

  const [chars, setChars] = useState<string[]>(() => {
    try {
      if (state.values?.characteristicIds)
        return JSON.parse(state.values.characteristicIds) as string[];
    } catch {
      /* usa o inicial */
    }
    return initial.characteristicIds ?? [];
  });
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

  /** Campo simples: rótulo, erro, valor anterior e trava pós-aprovação. */
  const field = (
    name: string,
    label: string,
    control: 'text' | 'date' | 'textarea' | 'money' | 'number',
    opts: { required?: boolean; hint?: string; wide?: boolean } = {},
  ) => {
    const common = {
      id: name,
      name,
      defaultValue: v(name),
      disabled: isLocked(name),
      ...invalid(name, err(name)),
    };
    let input: ReactNode;
    if (control === 'date') input = <DatePicker {...common} />;
    else if (control === 'textarea') input = <Textarea {...common} />;
    else input = <Input {...common} inputMode={control === 'text' ? undefined : 'decimal'} />;
    return (
      <FormField
        label={label}
        name={name}
        required={opts.required}
        error={err(name)}
        {...(opts.hint ? { hint: opts.hint } : {})}
        className={opts.wide ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5'}
      >
        {input}
      </FormField>
    );
  };
  const select = (
    name: string,
    label: string,
    children: ReactNode,
    opts: { required?: boolean; hint?: string; fallback?: string } = {},
  ) => (
    <FormField
      label={label}
      name={name}
      required={opts.required}
      error={err(name)}
      {...(opts.hint ? { hint: opts.hint } : {})}
    >
      <Select
        id={name}
        name={name}
        defaultValue={v(name) || opts.fallback || ''}
        disabled={isLocked(name)}
        {...invalid(name, err(name))}
      >
        {children}
      </Select>
    </FormField>
  );

  const current = steps[step]!;
  const last = step === steps.length - 1;
  const hasError = (s: (typeof STEPS)[number]) =>
    s.fields.some((f) => Boolean(state.fieldErrors?.[f]));

  return (
    <form
      // Envio manual (sem `action`): o React não limpa o formulário depois da resposta, então
      // uma recusa do servidor mantém tudo o que foi digitado em todas as etapas.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="space-y-6"
      noValidate
    >
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      {initial.status ? <input type="hidden" name="status" value={initial.status} /> : null}
      {initial.version ? (
        <input type="hidden" name="version" value={String(initial.version)} />
      ) : null}
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      <input type="hidden" name="characteristicIds" value={JSON.stringify(chars)} />

      <nav aria-label="Etapas do cadastro">
        <ol className="flex flex-wrap gap-2">
          {steps.map((s, i) => (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => setStep(i)}
                aria-current={i === step ? 'step' : undefined}
                className={`rounded-full border px-3 py-1 text-sm ${
                  i === step
                    ? 'border-primary bg-primary text-primary-fg'
                    : hasError(s)
                      ? 'border-critical-line bg-critical-soft text-critical-fg'
                      : 'border-line text-fg-muted hover:text-fg'
                }`}
              >
                {i + 1}. {s.title}
                {hasError(s) ? <span className="sr-only"> (com erros)</span> : null}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <FormMessage message={state.message} />
      {locked ? (
        <p className="rounded-lg border border-info-line bg-info-soft px-3 py-2 text-sm text-info-fg">
          Contrato aprovado: partes, objeto, vigência, valor e itens só mudam por termo aditivo ou
          apostilamento. Aqui você ajusta os demais dados, informando o motivo.
        </p>
      ) : null}

      <h2 ref={heading} tabIndex={-1} className="text-base font-semibold text-heading outline-none">
        Etapa {step + 1} de {steps.length}: {current.title}
      </h2>

      <fieldset hidden={current.key !== 'identificacao'} disabled={pending}>
        <legend className="sr-only">Identificação</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {field('number', 'Número do contrato', 'text', { required: true, hint: 'Ex.: 015/2026' })}
          {field('year', 'Exercício', 'number', { hint: 'Se vazio, o ano do início da vigência' })}
          {select('instrumentType', 'Tipo de instrumento', options(INSTRUMENT_TYPES), {
            fallback: 'contrato',
          })}
          {field('instrumentNumber', 'Número do instrumento', 'text')}
          {field('processNumber', 'Número do processo', 'text')}
          {field('procurementNumber', 'Número do procedimento', 'text', {
            hint: 'Pregão, dispensa ou inexigibilidade de origem',
          })}
          {field('object', 'Objeto', 'textarea', { required: true, wide: true })}
          {field('objectDetails', 'Detalhamento do objeto', 'textarea', { wide: true })}
          {select(
            'categoryId',
            'Categoria',
            <>
              <option value="">Selecione</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </>,
            { required: true },
          )}
        </div>
        {characteristics.length > 0 ? (
          <fieldset className="mt-4">
            <legend className="text-sm font-medium text-fg">Características</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {characteristics.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={chars.includes(c.id)}
                    onChange={(e) =>
                      setChars((cur) =>
                        e.target.checked ? [...cur, c.id] : cur.filter((x) => x !== c.id),
                      )
                    }
                  />
                  {c.name}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
      </fieldset>

      <fieldset hidden={current.key !== 'origem'} disabled={pending}>
        <legend className="sr-only">Origem e fundamento</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Origem da contratação"
            name="procurementOrigin"
            required
            error={err('procurementOrigin')}
          >
            <Select
              id="procurementOrigin"
              name="procurementOrigin"
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
            >
              {options(PROCUREMENT_ORIGINS)}
            </Select>
          </FormField>
          {origin === 'licitacao' ? (
            select(
              'biddingModality',
              'Modalidade',
              <>
                <option value="">Selecione</option>
                {options(BIDDING_MODALITIES)}
              </>,
              { required: true, fallback: initial.id ? '' : 'pregao' },
            )
          ) : (
            <input type="hidden" name="biddingModality" value="" />
          )}
          {origin === 'licitacao' ? field('biddingNumber', 'Número da licitação', 'text') : null}
          {origin === 'licitacao' ? field('biddingYear', 'Ano da licitação', 'number') : null}
          {select('legalRegime', 'Regime jurídico', options(LEGAL_REGIMES), {
            fallback: 'lei_14133',
          })}
          {field('legalBasis', 'Fundamento legal', 'text', { hint: 'Ex.: Lei nº 14.133/2021' })}
          {field('legalArticle', 'Artigo', 'text')}
          {field('legalItem', 'Inciso', 'text')}
          {field('pncpControlNumber', 'Número de controle no PNCP', 'text')}
          {field('pncpUrl', 'Link no PNCP', 'text', { hint: 'Endereço https' })}
          {field('pncpPurchaseCnpj', 'CNPJ da contratação no PNCP', 'text', {
            hint: 'Contratação de origem (cnpjCompra). Necessária para publicar o contrato.',
          })}
          {field('pncpPurchaseYear', 'Ano da contratação no PNCP', 'number')}
          {field('pncpPurchaseSequence', 'Sequencial da contratação no PNCP', 'number')}
          {field('pncpAtaSequence', 'Sequencial da ata no PNCP', 'number', {
            hint: 'Só para contratação por registro de preços.',
          })}
        </div>
      </fieldset>

      <fieldset hidden={current.key !== 'partes'} disabled={pending}>
        <legend className="sr-only">Partes</legend>
        <div className="grid gap-4 sm:grid-cols-2">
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
          <FormField label="Fornecedor" name="supplierId" required error={err('supplierId')}>
            <Select
              id="supplierId"
              name="supplierId"
              value={supplierId}
              disabled={locked}
              onChange={(e) => changeSupplier(e.target.value)}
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
          <FormField
            label="Representante legal do fornecedor"
            name="supplierRepresentativeId"
            error={err('supplierRepresentativeId')}
            hint={
              supplierId && reps.length === 0
                ? 'Cadastre o representante no fornecedor para escolher aqui'
                : 'Contato cadastrado no fornecedor'
            }
          >
            <Select
              id="supplierRepresentativeId"
              name="supplierRepresentativeId"
              defaultValue={v('supplierRepresentativeId')}
              key={`${supplierId}-${reps.length}`}
              {...invalid('supplierRepresentativeId', err('supplierRepresentativeId'))}
            >
              <option value="">Não informado</option>
              {reps.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                  {r.jobTitle ? ` · ${r.jobTitle}` : ''}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
      </fieldset>

      <fieldset hidden={current.key !== 'valores'} disabled={pending} className="space-y-6">
        <legend className="sr-only">Valores e vigência</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          {field('globalValue', 'Valor global (R$)', 'money', {
            required: true,
            hint: 'Ex.: 120.000,00',
          })}
          {field('estimatedValue', 'Valor estimado (R$)', 'money')}
          {field('baseDate', 'Data-base', 'date')}
          {field('financialNotes', 'Observações financeiras', 'textarea', { wide: true })}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {field('signedOn', 'Assinatura', 'date')}
          {field('publishedOn', 'Publicação', 'date')}
          {field('executionStartsOn', 'Início da execução', 'date')}
          {field('startsOn', 'Início da vigência', 'date', { required: true })}
          {field('endsOn', 'Fim da vigência', 'date', { required: true })}
          {field('expectedEndOn', 'Encerramento previsto', 'date')}
          {field('termQuantity', 'Prazo', 'number', { hint: 'Quantidade' })}
          {select(
            'termUnit',
            'Unidade do prazo',
            <>
              <option value="">Não informado</option>
              {options(TERM_UNITS)}
            </>,
          )}
          {select(
            'validityRegime',
            'Regime de vigência',
            <>
              <option value="">Não informado</option>
              {options(VALIDITY_REGIMES)}
            </>,
          )}
          {select(
            'extensionPossibility',
            'Possibilidade de prorrogação',
            options(EXTENSION_POSSIBILITIES),
            {
              fallback: 'a_avaliar',
              hint: 'A plataforma não presume prorrogação',
            },
          )}
          {field('termNotes', 'Observações sobre o prazo', 'textarea', { wide: true })}
        </div>
      </fieldset>

      {!locked ? (
        <fieldset hidden={current.key !== 'itens'} className="space-y-3" disabled={pending}>
          <legend className="sr-only">Itens</legend>
          {err('items') ? (
            <p className="text-xs font-medium text-critical-fg" role="alert">
              Revise os itens: {err('items')}
            </p>
          ) : null}
          {items.length === 0 ? (
            <p className="text-sm text-fg-muted">
              Nenhum item. Os itens são opcionais e podem ser incluídos depois, no rascunho.
            </p>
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
                Soma dos itens (prévia; o total oficial é calculado no servidor):{' '}
                <strong className="tabular-nums text-fg">{brl.format(itemsTotal)}</strong>
              </p>
            ) : null}
          </div>
        </fieldset>
      ) : null}

      <fieldset hidden={current.key !== 'revisao'} className="grid gap-4" disabled={pending}>
        <legend className="sr-only">Revisão</legend>
        <p className="text-sm text-fg-muted">
          Confira as etapas anteriores. Ao salvar, o servidor valida tudo de novo e, se algo faltar,
          esta tela abre a etapa com o problema.
        </p>
        {field('notes', 'Observações', 'textarea')}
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

      <div className="flex flex-wrap justify-between gap-3 border-t border-line pt-4">
        <Button
          type="button"
          variant="secondary"
          disabled={step === 0}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
        >
          Voltar
        </Button>
        <div className="flex gap-2">
          {!last ? (
            <Button type="button" onClick={() => setStep((s) => s + 1)}>
              Próxima etapa
            </Button>
          ) : null}
          <Button type="submit" variant={last ? 'primary' : 'secondary'} disabled={pending}>
            {pending ? 'Salvando…' : initial.id ? 'Salvar alterações' : 'Registrar rascunho'}
          </Button>
        </div>
      </div>
    </form>
  );
}
