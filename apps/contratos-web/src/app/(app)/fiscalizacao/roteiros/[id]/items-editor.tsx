'use client';

import {
  CHECKLIST_RESPONSE_TYPES,
  type ChecklistItem,
  type ChecklistItemInput,
} from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Row = ChecklistItemInput & { key: string };

const field = 'block min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm';

const blank = (): Row => ({
  key: crypto.randomUUID(),
  section: null,
  question: '',
  criterion: null,
  responseType: 'conformity',
  required: true,
  allowNotApplicable: true,
  evidenceOnNonConformity: false,
  numberUnit: null,
});

/** Editor das perguntas do rascunho: incluir, reordenar, remover e salvar tudo de uma vez. */
export function ItemsEditor({
  action,
  templateId,
  versionId,
  items,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  templateId: string;
  versionId: string;
  items: ChecklistItem[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [rows, setRows] = useState<Row[]>(() =>
    items.map((it) => {
      const { id, ...rest } = it;
      delete (rest as Partial<ChecklistItem>).position;
      return { ...rest, key: id } as Row;
    }),
  );
  const set = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) =>
    setRows((rs) => {
      const next = [...rs];
      const [r] = next.splice(i, 1);
      next.splice(i + d, 0, r!);
      return next;
    });
  const payload = rows
    .map((row) => {
      const r = { ...row } as Partial<Row>;
      delete r.key;
      return r as ChecklistItemInput;
    })
    .map((r) => ({
      ...r,
      section: r.section?.trim() || null,
      criterion: r.criterion?.trim() || null,
      numberUnit: r.responseType === 'number' ? r.numberUnit?.trim() || null : null,
      allowNotApplicable: r.responseType === 'conformity' ? r.allowNotApplicable : false,
      evidenceOnNonConformity: r.responseType === 'conformity' ? r.evidenceOnNonConformity : false,
    }));

  return (
    <form action={formAction} className="space-y-4 p-5">
      <input type="hidden" name="id" value={templateId} />
      <input type="hidden" name="versionId" value={versionId} />
      <input type="hidden" name="items" value={JSON.stringify(payload)} />
      <FormMessage message={state.message} />
      {rows.length === 0 ? <p className="text-sm text-fg-muted">Nenhuma pergunta ainda.</p> : null}
      <ol className="space-y-4">
        {rows.map((r, i) => (
          <li key={r.key} className="space-y-3 rounded-lg border border-line p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-heading">Pergunta {i + 1}</p>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  aria-label={`Subir a pergunta ${i + 1}`}
                >
                  ↑
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={i === rows.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label={`Descer a pergunta ${i + 1}`}
                >
                  ↓
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                  aria-label={`Remover a pergunta ${i + 1}`}
                >
                  Remover
                </Button>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
              <label className="space-y-1 text-sm">
                <span className="block font-medium">Seção</span>
                <input
                  className={field}
                  value={r.section ?? ''}
                  onChange={(e) => set(i, { section: e.target.value })}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="block font-medium">Pergunta *</span>
                <input
                  className={field}
                  value={r.question}
                  onChange={(e) => set(i, { question: e.target.value })}
                />
              </label>
            </div>
            <label className="block space-y-1 text-sm">
              <span className="block font-medium">Critério de verificação</span>
              <input
                className={field}
                value={r.criterion ?? ''}
                onChange={(e) => set(i, { criterion: e.target.value })}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span className="block font-medium">Tipo de resposta</span>
                <select
                  className={field}
                  value={r.responseType}
                  onChange={(e) => set(i, { responseType: e.target.value as Row['responseType'] })}
                >
                  {Object.entries(CHECKLIST_RESPONSE_TYPES).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              {r.responseType === 'number' ? (
                <label className="space-y-1 text-sm">
                  <span className="block font-medium">Unidade</span>
                  <input
                    className={field}
                    value={r.numberUnit ?? ''}
                    onChange={(e) => set(i, { numberUnit: e.target.value })}
                  />
                </label>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  checked={r.required}
                  onChange={(e) => set(i, { required: e.target.checked })}
                />
                Obrigatória
              </label>
              {r.responseType === 'conformity' ? (
                <>
                  <label className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={r.allowNotApplicable}
                      onChange={(e) => set(i, { allowNotApplicable: e.target.checked })}
                    />
                    Aceita &quot;não aplicável&quot;
                  </label>
                  <label className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={r.evidenceOnNonConformity}
                      onChange={(e) => set(i, { evidenceOnNonConformity: e.target.checked })}
                    />
                    Exige evidência se não conforme
                  </label>
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap justify-between gap-2">
        <Button type="button" variant="secondary" onClick={() => setRows((rs) => [...rs, blank()])}>
          Incluir pergunta
        </Button>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Salvando…' : 'Salvar perguntas'}
        </Button>
      </div>
    </form>
  );
}
