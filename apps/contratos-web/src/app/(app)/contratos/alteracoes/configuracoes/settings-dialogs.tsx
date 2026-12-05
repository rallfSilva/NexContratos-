'use client';

import {
  type ChangeLimitRule,
  type ChangeType,
  INSTRUMENT_KINDS,
  LIMIT_SCOPES,
  WORKFLOW_CLOSING_STEPS,
  WORKFLOW_STEPS,
  type WorkflowStep,
  type WorkflowTemplate,
} from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Input, Select } from '@nexmind/ui/next';
import { useState } from 'react';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitReason, KitSelect } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const pctBr = (v: string) => String(Number(v)).replace('.', ',');

/** Edita nome, instrumento padrão, fundamento e situação de um tipo de alteração. */
export function TypeEditDialog({ action, type }: { action: Action; type: ChangeType }) {
  return (
    <FormDialog
      action={action}
      title={`Editar "${type.name}"`}
      description="A mudança vale para os pedidos novos. Pedidos já registrados mantêm o tipo."
      triggerLabel="Editar"
      triggerVariant="ghost"
      submitLabel="Salvar"
      hidden={{ id: type.id }}
    >
      {(kit) => (
        <>
          <KitInput kit={kit} name="name" label="Nome" required initial={type.name} />
          <KitSelect
            kit={kit}
            name="defaultInstrument"
            label="Instrumento padrão"
            required
            options={INSTRUMENT_KINDS}
            initial={type.defaultInstrument}
          />
          <KitInput
            kit={kit}
            name="legalBasis"
            label="Fundamento sugerido"
            initial={type.legalBasis}
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="active"
              defaultChecked={kit.state.values ? kit.state.values.active === 'on' : type.active}
            />
            Ativo (aparece para novos pedidos)
          </label>
          <KitReason kit={kit} />
        </>
      )}
    </FormDialog>
  );
}

/** Percentuais de acréscimo e supressão de um regime (art. 125 da Lei 14.133/2021). */
export function LimitEditDialog({ action, rule }: { action: Action; rule: ChangeLimitRule }) {
  return (
    <FormDialog
      action={action}
      title={`Limites: ${LIMIT_SCOPES[rule.scope]}`}
      description="Os pedidos e instrumentos novos passam a conferir os percentuais informados. O que já foi formalizado não muda."
      triggerLabel="Editar"
      triggerVariant="ghost"
      submitLabel="Salvar"
      hidden={{ id: rule.id }}
    >
      {(kit) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <KitInput
              kit={kit}
              name="additionsPct"
              label="Acréscimos (%)"
              required
              initial={pctBr(rule.additionsPct)}
            />
            <KitInput
              kit={kit}
              name="suppressionsPct"
              label="Supressões (%)"
              required
              initial={pctBr(rule.suppressionsPct)}
            />
          </div>
          <KitInput kit={kit} name="legalBasis" label="Fundamento" initial={rule.legalBasis} />
          <KitReason kit={kit} />
        </>
      )}
    </FormDialog>
  );
}

interface StepDraft {
  stepCode: WorkflowStep;
  roleCode: string;
  dueDays: string;
  required: boolean;
}

/** Etapas do fluxo: ordem, perfil responsável, prazo e se é obrigatória. */
export function WorkflowEditDialog({
  action,
  template,
  roles,
  title,
}: {
  action: Action;
  template: WorkflowTemplate;
  roles: { code: string; name: string }[];
  title: string;
}) {
  return (
    <FormDialog
      action={action}
      title={`Fluxo: ${title}`}
      description="O fluxo começa pelo registro e tem a decisão da autoridade. As etapas de instrução vêm antes da decisão e as finais depois, na ordem própria. Pedidos abertos seguem na etapa em que estão."
      triggerLabel="Editar etapas"
      triggerVariant="ghost"
      submitLabel="Salvar fluxo"
      hidden={{ id: template.id }}
    >
      {(kit) => (
        <>
          <StepsEditor
            initial={template.steps.map((s) => ({
              stepCode: s.stepCode,
              roleCode: s.roleCode ?? '',
              dueDays: s.dueDays ? String(s.dueDays) : '',
              required: s.required,
            }))}
            roles={roles}
            error={kit.err('steps')}
          />
          <KitReason kit={kit} />
        </>
      )}
    </FormDialog>
  );
}

function StepsEditor({
  initial,
  roles,
  error,
}: {
  initial: StepDraft[];
  roles: { code: string; name: string }[];
  error: string | undefined;
}) {
  const [steps, setSteps] = useState<StepDraft[]>(initial);
  const used = new Set(steps.map((s) => s.stepCode));
  const available = (Object.keys(WORKFLOW_STEPS) as WorkflowStep[]).filter((c) => !used.has(c));
  const [adding, setAdding] = useState<string>('');
  const fixed = (c: WorkflowStep) => c === 'registro' || c === 'decisao';
  const closing = WORKFLOW_CLOSING_STEPS as readonly string[];

  const move = (i: number, delta: number) =>
    setSteps((ss) => {
      const j = i + delta;
      if (j < 0 || j >= ss.length) return ss;
      const next = [...ss];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const set = (i: number, patch: Partial<StepDraft>) =>
    setSteps((ss) => ss.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const add = () => {
    if (!adding) return;
    const code = adding as WorkflowStep;
    setSteps((ss) => {
      const step = { stepCode: code, roleCode: '', dueDays: '', required: true };
      // instrução entra antes da decisão; etapa final, no fim
      const at = closing.includes(code) ? ss.length : ss.findIndex((s) => s.stepCode === 'decisao');
      const next = [...ss];
      next.splice(at < 0 ? ss.length : at, 0, step);
      return next;
    });
    setAdding('');
  };

  const payload = steps.map((s) => ({
    stepCode: s.stepCode,
    roleCode: s.roleCode || null,
    dueDays: s.dueDays ? Number(s.dueDays) : null,
    required: s.required,
  }));

  return (
    <div className="space-y-3">
      <input type="hidden" name="steps" value={JSON.stringify(payload)} />
      {error ? (
        <p className="text-sm font-medium text-critical-fg" role="alert">
          {error}
        </p>
      ) : null}
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={s.stepCode} className="rounded-md border border-line p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {i + 1}. {WORKFLOW_STEPS[s.stepCode]}
              </span>
              <span className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => move(i, -1)}
                  disabled={i === 0 || s.stepCode === 'registro'}
                  aria-label={`Subir ${WORKFLOW_STEPS[s.stepCode]}`}
                >
                  ↑
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => move(i, 1)}
                  disabled={i === steps.length - 1 || s.stepCode === 'registro'}
                  aria-label={`Descer ${WORKFLOW_STEPS[s.stepCode]}`}
                >
                  ↓
                </Button>
                {fixed(s.stepCode) ? null : (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setSteps((ss) => ss.filter((_, j) => j !== i))}
                  >
                    Retirar
                  </Button>
                )}
              </span>
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="block text-xs text-fg-muted">Perfil responsável</span>
                <Select
                  value={s.roleCode}
                  onChange={(e) => set(i, { roleCode: e.target.value })}
                  aria-label={`Perfil de ${WORKFLOW_STEPS[s.stepCode]}`}
                >
                  <option value="">Qualquer perfil com a permissão</option>
                  {roles.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="space-y-1">
                <span className="block text-xs text-fg-muted">Prazo (dias)</span>
                <Input
                  inputMode="numeric"
                  value={s.dueDays}
                  onChange={(e) => set(i, { dueDays: e.target.value.replace(/\D/g, '') })}
                  aria-label={`Prazo de ${WORKFLOW_STEPS[s.stepCode]}`}
                />
              </label>
              <label className="flex items-center gap-2 pt-5">
                <input
                  type="checkbox"
                  checked={s.required}
                  disabled={fixed(s.stepCode)}
                  onChange={(e) => set(i, { required: e.target.checked })}
                />
                Obrigatória
              </label>
            </div>
          </li>
        ))}
      </ol>
      {available.length > 0 ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className="block text-xs text-fg-muted">Incluir etapa</span>
            <Select value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">Escolha…</option>
              {available.map((c) => (
                <option key={c} value={c}>
                  {WORKFLOW_STEPS[c]}
                </option>
              ))}
            </Select>
          </label>
          <Button type="button" variant="secondary" onClick={add} disabled={!adding}>
            Incluir
          </Button>
        </div>
      ) : null}
    </div>
  );
}
