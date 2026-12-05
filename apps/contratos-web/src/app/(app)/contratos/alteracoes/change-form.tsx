'use client';

import {
  CADASTRAL_FIELDS,
  CHANGE_DIRECTIONS,
  CHANGE_INITIATIVES,
  CHANGE_LINE_NATURES,
  CHANGE_ORIGINS,
  type ChangeLineNature,
  type ChangeType,
  INSTRUMENT_KINDS,
  LIMIT_SCOPES,
} from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { DatePicker, Input, Select, Textarea } from '@nexmind/ui/next';
import { type ReactNode, useActionState, useState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';
import { emptyLine, type LineDraft, NATURE_FOR_TRACK } from './line-draft';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export interface Option {
  id: string;
  label: string;
}

export interface ItemOption {
  id: string;
  label: string;
  unit: string;
  unitPrice: string;
}

/**
 * Pedido de alteração: tipo, fundamentos e as alterações identificadas. Cada linha diz o que muda
 * (item, prazo, preço, valor, cláusula); os efeitos só valem quando o instrumento é formalizado.
 */
export function ChangeForm({
  action,
  hidden,
  types,
  items,
  units,
  commitments = [],
  initial,
  initialLines,
  submitLabel,
}: {
  action: Action;
  hidden: Record<string, string>;
  types: ChangeType[];
  items: ItemOption[];
  commitments?: Option[];
  units: { id: string; name: string }[];
  initial: Record<string, string>;
  initialLines: LineDraft[];
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (name: string) => state.values?.[name] ?? initial[name] ?? '';
  const err = (name: string) => state.fieldErrors?.[name];
  const [typeId, setTypeId] = useState(v('changeTypeId'));
  const type = types.find((t) => t.id === typeId);
  const [lines, setLines] = useState<LineDraft[]>(() => {
    const raw = state.values?.lines;
    if (raw) {
      try {
        return JSON.parse(raw) as LineDraft[];
      } catch {
        // volta para as linhas iniciais
      }
    }
    return initialLines;
  });
  const set = (i: number, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const field = (
    name: string,
    label: string,
    node: ReactNode,
    opts?: { hint?: string; required?: boolean; className?: string },
  ) => (
    <FormField
      label={label}
      name={`f-${name}`}
      error={err(name)}
      {...(opts?.hint ? { hint: opts.hint } : {})}
      {...(opts?.required ? { required: true } : {})}
      {...(opts?.className ? { className: opts.className } : {})}
    >
      {node}
    </FormField>
  );
  const reequilibrio = type?.track === 'reequilibrio';

  return (
    <form action={formAction} className="space-y-6 p-5" noValidate>
      {Object.entries(hidden).map(([k, val]) => (
        <input key={k} type="hidden" name={k} value={val} />
      ))}
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      <FormMessage message={state.message} />

      <div className="grid gap-4 sm:grid-cols-2">
        {hidden.id
          ? null
          : field(
              'changeTypeId',
              'Tipo de alteração',
              <Select
                id="f-changeTypeId"
                name="changeTypeId"
                value={typeId}
                onChange={(e) => {
                  setTypeId(e.target.value);
                  const t = types.find((x) => x.id === e.target.value);
                  if (
                    t &&
                    lines.length === 1 &&
                    !lines[0]!.quantityDelta &&
                    !lines[0]!.unitPriceAfter
                  ) {
                    setLines([emptyLine(NATURE_FOR_TRACK[t.track] ?? 'quantitativa')]);
                  }
                }}
                {...invalid('f-changeTypeId', err('changeTypeId'))}
              >
                <option value="">Escolha…</option>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>,
              {
                required: true,
                ...(type?.legalBasis ? { hint: type.legalBasis } : {}),
              },
            )}
        {field(
          'plannedInstrument',
          'Instrumento previsto',
          <Select
            id="f-plannedInstrument"
            name="plannedInstrument"
            key={type?.id ?? 'sem-tipo'}
            defaultValue={v('plannedInstrument') || type?.defaultInstrument || ''}
          >
            <option value="">Conforme o tipo</option>
            {Object.entries(INSTRUMENT_KINDS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>,
          { hint: 'Apostila para o que a lei permite (art. 136); termo aditivo para o resto.' },
        )}
        {field(
          'origin',
          'Origem',
          <Select id="f-origin" name="origin" defaultValue={v('origin')}>
            <option value="">Não se aplica</option>
            {Object.entries(CHANGE_ORIGINS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>,
        )}
        {field(
          'initiative',
          'Iniciativa',
          <Select
            id="f-initiative"
            name="initiative"
            defaultValue={v('initiative') || 'administracao'}
          >
            {Object.entries(CHANGE_INITIATIVES).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>,
        )}
        {field(
          'requestedOn',
          'Data do pedido',
          <DatePicker
            id="f-requestedOn"
            name="requestedOn"
            defaultValue={v('requestedOn')}
            {...invalid('f-requestedOn', err('requestedOn'))}
          />,
          { required: true },
        )}
        {field(
          'requestedAmount',
          'Valor pedido (R$)',
          <Input
            id="f-requestedAmount"
            name="requestedAmount"
            inputMode="decimal"
            defaultValue={v('requestedAmount')}
            {...invalid('f-requestedAmount', err('requestedAmount'))}
          />,
          { hint: 'Opcional. Ex.: 12.500,00' },
        )}
        {units.length
          ? field(
              'orgUnitId',
              'Unidade demandante',
              <Select id="f-orgUnitId" name="orgUnitId" defaultValue={v('orgUnitId')}>
                <option value="">Não informada</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>,
            )
          : null}
        {field(
          'limitScope',
          'Limite aplicável',
          <Select id="f-limitScope" name="limitScope" defaultValue={v('limitScope') || 'padrao'}>
            {Object.entries(LIMIT_SCOPES).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>,
          { hint: 'Reforma de edifício ou equipamento admite acréscimo maior (art. 125).' },
        )}
        {field(
          'description',
          'Descrição',
          <Textarea
            id="f-description"
            name="description"
            rows={3}
            defaultValue={v('description')}
            {...invalid('f-description', err('description'))}
          />,
          { required: true, className: 'space-y-1.5 sm:col-span-2' },
        )}
        {field(
          'justification',
          'Justificativa',
          <Textarea
            id="f-justification"
            name="justification"
            rows={4}
            defaultValue={v('justification')}
            {...invalid('f-justification', err('justification'))}
          />,
          {
            required: true,
            hint: 'Por que a alteração é necessária e por que agora.',
            className: 'space-y-1.5 sm:col-span-2',
          },
        )}
        {field(
          'legalBasis',
          'Fundamento legal',
          <Input
            id="f-legalBasis"
            name="legalBasis"
            defaultValue={v('legalBasis')}
            placeholder={type?.legalBasis ?? 'Ex.: art. 124, I, b, da Lei 14.133/2021'}
          />,
          { className: 'space-y-1.5 sm:col-span-2' },
        )}
        {field(
          'instrumentChoiceReason',
          'Por que este instrumento',
          <Input
            id="f-instrumentChoiceReason"
            name="instrumentChoiceReason"
            defaultValue={v('instrumentChoiceReason')}
          />,
          {
            hint: 'Opcional. Útil quando foge do padrão do tipo.',
            className: 'space-y-1.5 sm:col-span-2',
          },
        )}
      </div>

      {reequilibrio || v('facts') ? (
        <fieldset className="grid gap-4 rounded-lg border border-line p-4 sm:grid-cols-2">
          <legend className="px-1 text-sm font-medium">Fato superveniente (reequilíbrio)</legend>
          {field(
            'facts',
            'Fatos',
            <Textarea
              id="f-facts"
              name="facts"
              rows={4}
              defaultValue={v('facts')}
              {...invalid('f-facts', err('facts'))}
            />,
            {
              required: reequilibrio,
              hint: 'O fato imprevisível ou de consequências incalculáveis e o efeito no contrato.',
              className: 'space-y-1.5 sm:col-span-2',
            },
          )}
          {field(
            'eventsStartOn',
            'Início dos fatos',
            <DatePicker
              id="f-eventsStartOn"
              name="eventsStartOn"
              defaultValue={v('eventsStartOn')}
              {...invalid('f-eventsStartOn', err('eventsStartOn'))}
            />,
            { required: reequilibrio },
          )}
          {field(
            'eventsEndOn',
            'Fim dos fatos',
            <DatePicker
              id="f-eventsEndOn"
              name="eventsEndOn"
              defaultValue={v('eventsEndOn')}
              {...invalid('f-eventsEndOn', err('eventsEndOn'))}
            />,
          )}
        </fieldset>
      ) : null}

      <section aria-labelledby="linhas-titulo" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="linhas-titulo" className="text-base font-semibold text-heading">
              Alterações identificadas
            </h2>
            <p className="text-sm text-fg-muted">
              O que muda no contrato. Quantidade e preço com vírgula (ex.: 1.250,5).
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setLines((ls) => [...ls, emptyLine()])}
          >
            Incluir alteração
          </Button>
        </div>
        {err('lines') ? (
          <p className="text-sm font-medium text-critical-fg" role="alert">
            {err('lines')}
          </p>
        ) : null}
        {lines.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line p-4 text-sm text-fg-muted">
            Nenhuma alteração identificada ainda. Ela pode ser incluída depois, enquanto o pedido
            estiver aberto.
          </p>
        ) : null}
        {lines.map((l, i) => (
          <LineEditor
            key={i}
            index={i}
            line={l}
            items={items}
            commitments={commitments}
            err={(f) => err(`line.${i}.${f}`) ?? (f === 'nature' ? err(`line.${i}`) : undefined)}
            onChange={(patch) => set(i, patch)}
            onRemove={() => setLines((ls) => ls.filter((_, j) => j !== i))}
          />
        ))}
      </section>

      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}

function LineEditor({
  index,
  line: l,
  items,
  commitments,
  err,
  onChange,
  onRemove,
}: {
  index: number;
  line: LineDraft;
  items: ItemOption[];
  commitments: Option[];
  err: (field: string) => string | undefined;
  onChange: (patch: Partial<LineDraft>) => void;
  onRemove: () => void;
}) {
  const id = (f: string) => `l${index}-${f}`;
  const input = (
    f: keyof LineDraft,
    label: string,
    opts?: { hint?: string; type?: 'date' | 'decimal'; className?: string; required?: boolean },
  ) => (
    <FormField
      label={label}
      name={id(f)}
      error={err(f)}
      {...(opts?.hint ? { hint: opts.hint } : {})}
      {...(opts?.required ? { required: true } : {})}
      {...(opts?.className ? { className: opts.className } : {})}
    >
      {opts?.type === 'date' ? (
        <DatePicker
          id={id(f)}
          value={l[f]}
          onChange={(e) => onChange({ [f]: e.target.value })}
          {...invalid(id(f), err(f))}
        />
      ) : (
        <Input
          id={id(f)}
          value={l[f]}
          inputMode={opts?.type === 'decimal' ? 'decimal' : undefined}
          onChange={(e) => onChange({ [f]: e.target.value })}
          {...invalid(id(f), err(f))}
        />
      )}
    </FormField>
  );
  const textarea = (f: keyof LineDraft, label: string, required?: boolean) => (
    <FormField
      label={label}
      name={id(f)}
      error={err(f)}
      className="space-y-1.5 sm:col-span-2"
      {...(required ? { required: true } : {})}
    >
      <Textarea
        id={id(f)}
        rows={3}
        value={l[f]}
        onChange={(e) => onChange({ [f]: e.target.value })}
        {...invalid(id(f), err(f))}
      />
    </FormField>
  );
  const item = items.find((it) => it.id === l.contractItemId);
  const itemSelect = (allowNew: boolean) => (
    <FormField
      label="Item do contrato"
      name={id('contractItemId')}
      error={err('contractItemId')}
      required={!allowNew}
    >
      <Select
        id={id('contractItemId')}
        value={l.contractItemId}
        onChange={(e) => onChange({ contractItemId: e.target.value })}
        {...invalid(id('contractItemId'), err('contractItemId'))}
      >
        <option value="">{allowNew ? 'Item novo (não previsto no contrato)' : 'Escolha…'}</option>
        {items.map((it) => (
          <option key={it.id} value={it.id}>
            {it.label}
          </option>
        ))}
      </Select>
    </FormField>
  );
  const direction = (
    <FormField
      label="Sentido"
      name={id('direction')}
      error={err('direction')}
      required={l.nature === 'valor'}
    >
      <Select
        id={id('direction')}
        value={l.direction}
        onChange={(e) => onChange({ direction: e.target.value })}
        {...invalid(id('direction'), err('direction'))}
      >
        {l.nature === 'valor' ? <option value="">Escolha…</option> : null}
        {Object.entries(CHANGE_DIRECTIONS).map(([k, lb]) => (
          <option key={k} value={k}>
            {lb}
          </option>
        ))}
      </Select>
    </FormField>
  );
  return (
    <fieldset className="rounded-lg border border-line p-4">
      <legend className="px-1 text-sm font-medium">Alteração {index + 1}</legend>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <FormField label="Natureza" name={id('nature')} error={err('nature')} required>
          <Select
            id={id('nature')}
            value={l.nature}
            onChange={(e) => {
              const nature = e.target.value as ChangeLineNature;
              onChange({ nature, direction: nature === 'quantitativa' ? 'acrescimo' : '' });
            }}
          >
            {Object.entries(CHANGE_LINE_NATURES).map(([k, lb]) => (
              <option key={k} value={k}>
                {lb}
              </option>
            ))}
          </Select>
        </FormField>
        {l.nature === 'quantitativa' || l.nature === 'qualitativa' ? (
          <>
            {itemSelect(true)}
            {direction}
            {input('quantityDelta', `Quantidade${item ? ` (${item.unit})` : ''}`, {
              type: 'decimal',
              hint: 'Quanto acrescenta ou suprime.',
              required: l.nature === 'quantitativa',
            })}
            {!l.contractItemId ? (
              <>
                {input('newItemDescription', 'Descrição do item novo', { required: true })}
                {input('newItemUnit', 'Unidade do item novo', { required: true })}
                {input('unitPriceAfter', 'Preço unitário do item novo (R$)', {
                  type: 'decimal',
                  required: true,
                })}
              </>
            ) : null}
          </>
        ) : null}
        {l.nature === 'preco' ? (
          <>
            {itemSelect(false)}
            {input('unitPriceAfter', 'Novo preço unitário (R$)', {
              type: 'decimal',
              required: true,
              ...(item ? { hint: `Preço vigente: R$ ${item.unitPrice.replace('.', ',')}` } : {}),
            })}
          </>
        ) : null}
        {l.nature === 'prazo'
          ? input('termEndsAfter', 'Novo fim da vigência', { type: 'date', required: true })
          : null}
        {l.nature === 'valor' ? (
          <>
            {direction}
            {input('requestedAmount', 'Valor (R$)', { type: 'decimal', required: true })}
          </>
        ) : null}
        {l.nature === 'clausula'
          ? input('clauseReference', 'Cláusula', { hint: 'Ex.: cláusula 5.2' })
          : null}
        {l.nature !== 'valor' && l.nature !== 'prazo' && l.nature !== 'clausula'
          ? input('requestedAmount', 'Valor pedido (R$)', { type: 'decimal', hint: 'Opcional.' })
          : null}
        {input('effectsOn', 'Efeitos a partir de', {
          type: 'date',
          hint: 'Em branco: início do instrumento.',
        })}
        {l.nature === 'cadastral' ? (
          <FormField
            label="Dado cadastral"
            name={id('cadastralField')}
            error={err('cadastralField')}
            required
          >
            <Select
              id={id('cadastralField')}
              value={l.cadastralField}
              onChange={(e) => onChange({ cadastralField: e.target.value, commitmentId: '' })}
              {...invalid(id('cadastralField'), err('cadastralField'))}
            >
              <option value="">Escolha…</option>
              {Object.entries(CADASTRAL_FIELDS).map(([k, lb]) => (
                <option key={k} value={k}>
                  {lb}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        {l.nature === 'cadastral' && l.cadastralField === 'empenho' ? (
          <FormField
            label="Empenho"
            name={id('commitmentId')}
            error={err('commitmentId')}
            required
            {...(commitments.length === 0
              ? { hint: 'Nenhum empenho deste contrato registrado no financeiro.' }
              : {})}
          >
            <Select
              id={id('commitmentId')}
              value={l.commitmentId}
              onChange={(e) => onChange({ commitmentId: e.target.value })}
              {...invalid(id('commitmentId'), err('commitmentId'))}
            >
              <option value="">Escolha…</option>
              {commitments.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        {l.nature === 'cadastral' &&
        (l.cadastralField === 'razao_social' || l.cadastralField === 'nome_fantasia') ? (
          <>
            {input('textBefore', 'Nome atual')}
            {input('textAfter', 'Novo nome', { required: true })}
          </>
        ) : null}
        {l.nature === 'clausula' ||
        l.nature === 'qualitativa' ||
        (l.nature === 'cadastral' && l.cadastralField === 'outro') ? (
          <>
            {textarea('textBefore', 'Redação atual')}
            {textarea('textAfter', 'Nova redação', l.nature === 'clausula')}
          </>
        ) : null}
        {textarea('description', 'Observação')}
      </div>
      <div className="mt-3 flex justify-end">
        <Button type="button" variant="ghost" onClick={onRemove}>
          Remover alteração {index + 1}
        </Button>
      </div>
    </fieldset>
  );
}
