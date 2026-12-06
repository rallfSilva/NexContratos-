'use client';

import {
  WORKFLOW_ASSIGNEE_TYPES,
  WORKFLOW_CONDITION_TYPES,
  WORKFLOW_STAGE_TYPES,
  type WorkflowStage,
  type WorkflowStageInput,
} from '@nexmind/contracts';
import { Button, inputClass } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Option = { id: string; label: string };
type Row = WorkflowStageInput & { key: number };

const toRow = (s: WorkflowStage, i: number): Row => ({
  key: i,
  code: s.code,
  name: s.name,
  stageType: s.stageType,
  assigneeType: s.assigneeType,
  assigneeId: s.assignee?.id ?? null,
  dueDays: s.dueDays,
  dueBusinessDays: s.dueBusinessDays,
  escalateAfterDays: s.escalateAfterDays,
  nextOnApprove: s.nextOnApprove,
  nextOnReturn: s.nextOnReturn,
  allowReject: s.allowReject,
  allowComplement: s.allowComplement,
  conditionType: s.conditionType,
  conditionValue: s.conditionValue,
  instructions: s.instructions,
});

/**
 * Construtor de fluxo (fase 10, tela 9): etapas em sequência, cada uma com tipo, responsável
 * (pessoa, perfil, unidade ou quem iniciou), prazo, desvios e condição. O servidor valida o
 * conjunto (códigos, ligações e segregação) ao gravar e ao publicar.
 */
export function StageEditor({
  action,
  definitionId,
  versionId,
  stages,
  people,
  roles,
  units,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  definitionId: string;
  versionId: string;
  stages: WorkflowStage[];
  people: Option[];
  roles: Option[];
  units: Option[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [rows, setRows] = useState<Row[]>(stages.map(toRow));
  const [next, setNext] = useState(stages.length);
  const update = (key: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) =>
    setRows((rs) => {
      const out = [...rs];
      const [r] = out.splice(i, 1);
      out.splice(i + d, 0, r!);
      return out;
    });
  const add = () => {
    setRows((rs) => [
      ...rs,
      {
        key: next,
        code: `etapa_${next + 1}`,
        name: 'Nova etapa',
        stageType: 'analise_administrativa',
        assigneeType: 'perfil',
        assigneeId: roles[0]?.id ?? null,
        dueDays: 5,
        dueBusinessDays: true,
        escalateAfterDays: 3,
        allowReject: true,
        allowComplement: true,
      },
    ]);
    setNext((n) => n + 1);
  };
  const optionsFor = (t: string) =>
    t === 'pessoa' ? people : t === 'perfil' ? roles : t === 'unidade' ? units : [];
  const payload = JSON.stringify(
    rows.map((row) => {
      const r: Omit<typeof row, 'key'> & { key?: number } = { ...row };
      delete r.key;
      return {
        ...r,
        assigneeId: r.assigneeType === 'iniciador' ? null : r.assigneeId || null,
        nextOnApprove: r.nextOnApprove || null,
        nextOnReturn: r.nextOnReturn || null,
        conditionType: r.conditionType || null,
        conditionValue: r.conditionType ? r.conditionValue || null : null,
      };
    }),
  );
  const errors = Object.entries(state.fieldErrors ?? {});
  return (
    <form action={formAction} className="space-y-4 p-5">
      <input type="hidden" name="id" value={definitionId} />
      <input type="hidden" name="versionId" value={versionId} />
      <input type="hidden" name="stages" value={payload} />
      <FormMessage message={state.message} />
      {errors.length ? (
        <ul role="alert" className="list-disc pl-5 text-sm text-critical-fg">
          {errors.map(([k, m]) => (
            <li key={k}>{m}</li>
          ))}
        </ul>
      ) : null}
      <ol className="space-y-4">
        {rows.map((r, i) => {
          const opts = optionsFor(r.assigneeType);
          const id = (f: string) => `s${r.key}-${f}`;
          return (
            <li key={r.key} className="rounded-md border border-line p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="font-semibold">Etapa {i + 1}</p>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    Subir
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={i === rows.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    Descer
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                  >
                    Remover
                  </Button>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-4">
                <label className="text-sm" htmlFor={id('name')}>
                  Nome
                  <input
                    id={id('name')}
                    value={r.name}
                    onChange={(e) => update(r.key, { name: e.target.value })}
                    className={inputClass}
                  />
                </label>
                <label className="text-sm" htmlFor={id('code')}>
                  Código
                  <input
                    id={id('code')}
                    value={r.code}
                    onChange={(e) => update(r.key, { code: e.target.value })}
                    className={inputClass}
                  />
                </label>
                <label className="text-sm" htmlFor={id('type')}>
                  Tipo
                  <select
                    id={id('type')}
                    value={r.stageType}
                    onChange={(e) =>
                      update(r.key, { stageType: e.target.value as Row['stageType'] })
                    }
                    className={inputClass}
                  >
                    {Object.entries(WORKFLOW_STAGE_TYPES).map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm" htmlFor={id('atype')}>
                  Responsável
                  <select
                    id={id('atype')}
                    value={r.assigneeType}
                    onChange={(e) => {
                      const t = e.target.value as Row['assigneeType'];
                      update(r.key, { assigneeType: t, assigneeId: optionsFor(t)[0]?.id ?? null });
                    }}
                    className={inputClass}
                  >
                    {Object.entries(WORKFLOW_ASSIGNEE_TYPES).map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                {r.assigneeType !== 'iniciador' ? (
                  <label className="text-sm md:col-span-2" htmlFor={id('aid')}>
                    {WORKFLOW_ASSIGNEE_TYPES[r.assigneeType]}
                    {opts.length ? (
                      <select
                        id={id('aid')}
                        value={r.assigneeId ?? ''}
                        onChange={(e) => update(r.key, { assigneeId: e.target.value })}
                        className={inputClass}
                      >
                        {opts.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={id('aid')}
                        value={r.assigneeId ?? ''}
                        placeholder="identificador"
                        onChange={(e) => update(r.key, { assigneeId: e.target.value })}
                        className={inputClass}
                      />
                    )}
                  </label>
                ) : null}
                <label className="text-sm" htmlFor={id('due')}>
                  Prazo (dias)
                  <input
                    id={id('due')}
                    inputMode="numeric"
                    value={r.dueDays ?? 0}
                    onChange={(e) => update(r.key, { dueDays: Number(e.target.value) || 0 })}
                    className={inputClass}
                  />
                </label>
                <label className="text-sm" htmlFor={id('bd')}>
                  Contagem
                  <select
                    id={id('bd')}
                    value={r.dueBusinessDays ? 'u' : 'c'}
                    onChange={(e) => update(r.key, { dueBusinessDays: e.target.value === 'u' })}
                    className={inputClass}
                  >
                    <option value="u">Dias úteis</option>
                    <option value="c">Dias corridos</option>
                  </select>
                </label>
                <label className="text-sm" htmlFor={id('esc')}>
                  Escalonar após (dias)
                  <input
                    id={id('esc')}
                    inputMode="numeric"
                    value={r.escalateAfterDays ?? 0}
                    onChange={(e) =>
                      update(r.key, { escalateAfterDays: Number(e.target.value) || 0 })
                    }
                    className={inputClass}
                  />
                </label>
                <label className="text-sm" htmlFor={id('nap')}>
                  Aprovada, segue para
                  <select
                    id={id('nap')}
                    value={r.nextOnApprove ?? ''}
                    onChange={(e) => update(r.key, { nextOnApprove: e.target.value || null })}
                    className={inputClass}
                  >
                    <option value="">Próxima da lista</option>
                    {rows
                      .filter((x) => x.key !== r.key)
                      .map((x) => (
                        <option key={x.key} value={x.code}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="text-sm" htmlFor={id('nre')}>
                  Devolvida, volta para
                  <select
                    id={id('nre')}
                    value={r.nextOnReturn ?? ''}
                    onChange={(e) => update(r.key, { nextOnReturn: e.target.value || null })}
                    className={inputClass}
                  >
                    <option value="">Etapa anterior</option>
                    {rows
                      .filter((x) => x.key !== r.key)
                      .map((x) => (
                        <option key={x.key} value={x.code}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="text-sm" htmlFor={id('ct')}>
                  Condição para a etapa
                  <select
                    id={id('ct')}
                    value={r.conditionType ?? ''}
                    onChange={(e) =>
                      update(r.key, {
                        conditionType: (e.target.value || null) as Row['conditionType'],
                      })
                    }
                    className={inputClass}
                  >
                    <option value="">Sempre</option>
                    {Object.entries(WORKFLOW_CONDITION_TYPES).map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                {r.conditionType ? (
                  <label className="text-sm" htmlFor={id('cv')}>
                    Valor da condição
                    <input
                      id={id('cv')}
                      value={r.conditionValue ?? ''}
                      onChange={(e) => update(r.key, { conditionValue: e.target.value })}
                      className={inputClass}
                    />
                  </label>
                ) : null}
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={r.allowReject ?? true}
                    onChange={(e) => update(r.key, { allowReject: e.target.checked })}
                  />
                  Permite rejeitar
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={r.allowComplement ?? true}
                    onChange={(e) => update(r.key, { allowComplement: e.target.checked })}
                  />
                  Permite pedir complementação
                </label>
                <label className="text-sm md:col-span-4" htmlFor={id('ins')}>
                  Instruções para o responsável
                  <textarea
                    id={id('ins')}
                    rows={2}
                    value={r.instructions ?? ''}
                    onChange={(e) => update(r.key, { instructions: e.target.value || null })}
                    className={inputClass}
                  />
                </label>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Button type="button" variant="secondary" onClick={add}>
          Adicionar etapa
        </Button>
        <div className="flex items-end gap-3">
          <label className="text-sm" htmlFor="notes">
            Nota da versão
            <input id="notes" name="notes" className={inputClass} />
          </label>
          <Button type="submit" variant="primary" disabled={pending || rows.length === 0}>
            {pending ? 'Gravando…' : 'Gravar etapas do rascunho'}
          </Button>
        </div>
      </div>
    </form>
  );
}
