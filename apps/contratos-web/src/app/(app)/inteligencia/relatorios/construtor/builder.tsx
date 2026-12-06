'use client';

import { BUILDER_OPERATORS, type BuilderDatasetInfo } from '@nexmind/contracts';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { useActionState, useMemo, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { PreviewState } from '../actions';

type Action = (prev: PreviewState, fd: FormData) => Promise<PreviewState>;
type Filter = { field: string; op: keyof typeof BUILDER_OPERATORS; value: string };

const NO_VALUE = ['empty', 'not_empty'];

/**
 * Construtor de relatórios (fase 10, tela 11): escolhe o conjunto, os campos, filtros por tipo,
 * agrupamento com somas, ordenação e período. Só chaves e valores vão para o servidor.
 */
export function ReportBuilder({
  datasets,
  preview,
  save,
}: {
  datasets: BuilderDatasetInfo[];
  preview: Action;
  save: Action;
}) {
  const usable = datasets.filter((d) => d.available && d.fields.length);
  const [code, setCode] = useState(usable[0]?.code ?? '');
  const ds = usable.find((d) => d.code === code);
  const [fields, setFields] = useState<string[]>(ds?.fields.slice(0, 4).map((f) => f.key) ?? []);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [groupBy, setGroupBy] = useState('');
  const [sums, setSums] = useState<string[]>([]);
  const [sort, setSort] = useState('');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [period, setPeriod] = useState({ start: '', end: '' });
  const [limit, setLimit] = useState('1000');
  const [state, previewAction, previewing] = useActionState(preview, {});
  const [saveState, saveAction, saving] = useActionState(save, {});

  const pick = (c: string) => {
    const next = usable.find((d) => d.code === c);
    setCode(c);
    setFields(next?.fields.slice(0, 4).map((f) => f.key) ?? []);
    setFilters([]);
    setGroupBy('');
    setSums([]);
    setSort('');
  };
  const fieldOf = (k: string) => ds?.fields.find((f) => f.key === k);
  const definition = useMemo(
    () =>
      JSON.stringify({
        dataset: code,
        fields,
        filters: filters.map((f) => {
          const t = fieldOf(f.field)?.type;
          const value = NO_VALUE.includes(f.op)
            ? null
            : f.op === 'in'
              ? f.value
                  .split(';')
                  .map((x) => x.trim())
                  .filter(Boolean)
              : t === 'boolean'
                ? f.value === 'true'
                : f.value;
          return { field: f.field, op: f.op, value };
        }),
        groupBy: groupBy || null,
        sums: groupBy ? sums : [],
        sort: sort ? [{ field: sort, dir }] : [],
        period:
          period.start || period.end
            ? { field: null, start: period.start || null, end: period.end || null }
            : null,
        limit: Number(limit) || 1000,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [code, fields, filters, groupBy, sums, sort, dir, period, limit],
  );
  if (!ds) return <EmptyState title="Nenhum conjunto de dados liberado para o seu perfil" />;
  const numeric = ds.fields.filter((f) => f.type === 'number' || f.type === 'money');
  const sortOptions = groupBy
    ? [
        fieldOf(groupBy)!,
        { key: 'quantidade', label: 'Quantidade' },
        ...sums.map((k) => ({ key: `soma_${k}`, label: `Soma de ${fieldOf(k)?.label}` })),
      ]
    : fields.map((k) => fieldOf(k)!).filter(Boolean);
  const errors = Object.entries({ ...state.fieldErrors, ...saveState.fieldErrors });
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Montagem" />
        <div className="space-y-5 p-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Conjunto de dados" htmlFor="b-ds">
              <select
                id="b-ds"
                value={code}
                onChange={(e) => pick(e.target.value)}
                className={inputClass}
              >
                {usable.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Período: início" htmlFor="b-ps">
              <input
                id="b-ps"
                type="date"
                value={period.start}
                onChange={(e) => setPeriod((p) => ({ ...p, start: e.target.value }))}
                className={inputClass}
              />
            </Field>
            <Field label="Período: fim" htmlFor="b-pe">
              <input
                id="b-pe"
                type="date"
                value={period.end}
                onChange={(e) => setPeriod((p) => ({ ...p, end: e.target.value }))}
                className={inputClass}
              />
            </Field>
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Campos</legend>
            <div className="flex flex-wrap gap-3">
              {ds.fields.map((f) => (
                <label key={f.key} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={fields.includes(f.key)}
                    onChange={(e) =>
                      setFields((fs) =>
                        e.target.checked ? [...fs, f.key] : fs.filter((x) => x !== f.key),
                      )
                    }
                  />
                  {f.label}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Filtros</legend>
            {filters.map((f, i) => {
              const field = fieldOf(f.field);
              return (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <select
                    aria-label="Campo do filtro"
                    value={f.field}
                    onChange={(e) =>
                      setFilters((fs) =>
                        fs.map((x, j) =>
                          j === i
                            ? {
                                ...x,
                                field: e.target.value,
                                op: fieldOf(e.target.value)!.operators[0]!,
                                value: '',
                              }
                            : x,
                        ),
                      )
                    }
                    className={inputClass}
                  >
                    {ds.fields.map((x) => (
                      <option key={x.key} value={x.key}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Operador"
                    value={f.op}
                    onChange={(e) =>
                      setFilters((fs) =>
                        fs.map((x, j) =>
                          j === i ? { ...x, op: e.target.value as Filter['op'] } : x,
                        ),
                      )
                    }
                    className={inputClass}
                  >
                    {field?.operators.map((o) => (
                      <option key={o} value={o}>
                        {BUILDER_OPERATORS[o]}
                      </option>
                    ))}
                  </select>
                  {NO_VALUE.includes(f.op) ? null : field?.options && f.op !== 'in' ? (
                    <select
                      aria-label="Valor"
                      value={f.value}
                      onChange={(e) =>
                        setFilters((fs) =>
                          fs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                        )
                      }
                      className={inputClass}
                    >
                      <option value="">Escolha</option>
                      {Object.entries(field.options).map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                    </select>
                  ) : field?.type === 'boolean' ? (
                    <select
                      aria-label="Valor"
                      value={f.value}
                      onChange={(e) =>
                        setFilters((fs) =>
                          fs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                        )
                      }
                      className={inputClass}
                    >
                      <option value="true">Sim</option>
                      <option value="false">Não</option>
                    </select>
                  ) : (
                    <input
                      aria-label="Valor"
                      type={field?.type === 'date' ? 'date' : 'text'}
                      placeholder={f.op === 'in' ? 'valores separados por ;' : ''}
                      value={f.value}
                      onChange={(e) =>
                        setFilters((fs) =>
                          fs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                        )
                      }
                      className={inputClass}
                    />
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setFilters((fs) => fs.filter((_, j) => j !== i))}
                  >
                    Remover
                  </Button>
                </div>
              );
            })}
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setFilters((fs) => [
                  ...fs,
                  { field: ds.fields[0]!.key, op: ds.fields[0]!.operators[0]!, value: '' },
                ])
              }
            >
              Adicionar filtro
            </Button>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="Agrupar por" htmlFor="b-group">
              <select
                id="b-group"
                value={groupBy}
                onChange={(e) => {
                  setGroupBy(e.target.value);
                  setSort('');
                }}
                className={inputClass}
              >
                <option value="">Sem agrupamento</option>
                {ds.fields
                  .filter((f) => f.type !== 'money' && f.type !== 'number')
                  .map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
              </select>
            </Field>
            {groupBy && numeric.length ? (
              <fieldset className="sm:col-span-3">
                <legend className="mb-2 text-sm font-medium">Somar</legend>
                <div className="flex flex-wrap gap-3">
                  {numeric.map((f) => (
                    <label key={f.key} className="flex items-center gap-1.5 text-sm">
                      <input
                        type="checkbox"
                        checked={sums.includes(f.key)}
                        onChange={(e) =>
                          setSums((s) =>
                            e.target.checked ? [...s, f.key] : s.filter((x) => x !== f.key),
                          )
                        }
                      />
                      {f.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <Field label="Ordenar por" htmlFor="b-sort">
              <select
                id="b-sort"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className={inputClass}
              >
                <option value="">Padrão</option>
                {sortOptions.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Direção" htmlFor="b-dir">
              <select
                id="b-dir"
                value={dir}
                onChange={(e) => setDir(e.target.value as 'asc' | 'desc')}
                className={inputClass}
              >
                <option value="asc">Crescente</option>
                <option value="desc">Decrescente</option>
              </select>
            </Field>
            <Field label="Limite de linhas" htmlFor="b-limit" hint="Até 5.000.">
              <input
                id="b-limit"
                inputMode="numeric"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                className={inputClass}
              />
            </Field>
          </div>
          <FormMessage message={state.message ?? saveState.message} />
          {errors.length ? (
            <ul role="alert" className="list-disc pl-5 text-sm text-critical-fg">
              {errors.map(([k, m]) => (
                <li key={k}>{m}</li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <form action={previewAction}>
              <input type="hidden" name="definition" value={definition} />
              <Button type="submit" variant="primary" disabled={previewing || fields.length === 0}>
                {previewing ? 'Consultando…' : 'Ver prévia'}
              </Button>
            </form>
            {(['xlsx', 'csv'] as const).map((format) => (
              <form
                key={format}
                method="post"
                action="/inteligencia/relatorios/construtor/exportar"
              >
                <input type="hidden" name="definition" value={definition} />
                <input type="hidden" name="format" value={format} />
                <input
                  type="hidden"
                  name="title"
                  value={`Relatório de ${ds.title.toLowerCase()}`}
                />
                <Button type="submit" variant="secondary" disabled={fields.length === 0}>
                  Baixar {format.toUpperCase()}
                </Button>
              </form>
            ))}
          </div>
          <form
            action={saveAction}
            className="flex flex-wrap items-end justify-end gap-2 border-t border-line pt-4"
          >
            <input type="hidden" name="definition" value={definition} />
            <Field label="Salvar como modelo" htmlFor="b-name">
              <input
                id="b-name"
                name="templateName"
                placeholder="Nome do modelo"
                className={inputClass}
              />
            </Field>
            <label className="flex items-center gap-2 pb-2 text-sm">
              <input type="checkbox" name="shared" /> Compartilhar no órgão (só a definição)
            </label>
            <Button type="submit" variant="secondary" disabled={saving}>
              Salvar modelo
            </Button>
          </form>
        </div>
      </Card>
      {state.preview ? (
        <Card>
          <CardHeader
            title="Prévia"
            description={`${state.preview.rows.length} linha(s)${state.preview.truncated ? ' (limitada; baixe a planilha para ver tudo)' : ''}`}
          />
          {state.preview.rows.length === 0 ? (
            <EmptyState title="Nenhum registro no filtro" />
          ) : (
            <div className="max-h-[32rem] overflow-auto">
              <Table data-testid="builder-preview">
                <thead>
                  <tr>
                    {state.preview.columns.map((c) => (
                      <Th key={c.key}>{c.label}</Th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {state.preview.rows.map((r, i) => (
                    <tr key={i}>
                      {r.map((v, j) => (
                        <Td
                          key={j}
                          className={typeof v === 'number' ? 'text-right tabular-nums' : undefined}
                        >
                          {v === null
                            ? '—'
                            : typeof v === 'boolean'
                              ? v
                                ? 'Sim'
                                : 'Não'
                              : String(v)}
                        </Td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
