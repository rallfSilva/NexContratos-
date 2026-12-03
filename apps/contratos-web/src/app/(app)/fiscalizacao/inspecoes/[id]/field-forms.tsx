'use client';

import {
  CONFORMITY_VALUES,
  INSPECTION_RESULTS,
  type InspectionChecklistItem,
} from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Textarea } from '@nexmind/ui/next';
import { useActionState, useId } from 'react';
import { FormField } from '@/components/form-bits';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitReason, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const choice =
  'flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-line px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary';

/** Resposta a uma pergunta do roteiro: botões grandes para o celular, salva sem sair da tela. */
export function AnswerForm({
  action,
  inspectionId,
  item,
  disabled,
}: {
  action: Action;
  inspectionId: string;
  item: InspectionChecklistItem;
  disabled: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const uid = useId();
  const r = item.response;
  const current =
    item.responseType === 'conformity'
      ? (r?.conformity ?? '')
      : item.responseType === 'yes_no'
        ? r?.booleanValue === null || r?.booleanValue === undefined
          ? ''
          : r.booleanValue
            ? 'sim'
            : 'nao'
        : item.responseType === 'number'
          ? (r?.numberValue ?? '')
          : item.responseType === 'date'
            ? (r?.dateValue ?? '')
            : (r?.textValue ?? '');
  const value = state.values?.value ?? current;
  const options =
    item.responseType === 'conformity'
      ? Object.entries(CONFORMITY_VALUES).filter(
          ([k]) => k !== 'nao_aplicavel' || item.allowNotApplicable,
        )
      : item.responseType === 'yes_no'
        ? [
            ['sim', 'Sim'],
            ['nao', 'Não'],
          ]
        : null;
  const saved = state.values?.saved === '1';
  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="inspectionId" value={inspectionId} />
      <input type="hidden" name="itemId" value={item.id} />
      <input type="hidden" name="responseType" value={item.responseType} />
      <fieldset disabled={disabled || pending} className="space-y-3">
        <legend className="sr-only">Resposta</legend>
        {options ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {options.map(([k, label]) => (
              <label key={k} className={choice}>
                <input
                  type="radio"
                  name="value"
                  value={k}
                  defaultChecked={value === k}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </div>
        ) : (
          <FormField
            label={
              item.responseType === 'number'
                ? `Valor${item.numberUnit ? ` (${item.numberUnit})` : ''}`
                : item.responseType === 'date'
                  ? 'Data'
                  : 'Resposta'
            }
            name={`${uid}-value`}
          >
            {item.responseType === 'text' ? (
              <Textarea id={`${uid}-value`} name="value" defaultValue={value} rows={2} />
            ) : (
              <input
                id={`${uid}-value`}
                name="value"
                type={item.responseType === 'date' ? 'date' : 'text'}
                inputMode={item.responseType === 'number' ? 'decimal' : undefined}
                defaultValue={value}
                className="block min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm"
              />
            )}
          </FormField>
        )}
        <details open={Boolean(r?.observation)}>
          <summary className="cursor-pointer text-sm text-fg-muted">Observação</summary>
          <Textarea
            aria-label="Observação"
            name="observation"
            rows={2}
            defaultValue={state.values?.observation ?? r?.observation ?? ''}
            className="mt-2"
          />
        </details>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            role="status"
            className={`text-xs ${state.message && !saved ? 'font-medium text-critical-fg' : 'text-fg-muted'}`}
          >
            {state.message ??
              (r ? `Respondida por ${r.answeredBy ?? '—'}` : item.required ? 'Obrigatória' : '')}
          </p>
          <Button type="submit" variant="secondary" disabled={disabled || pending}>
            {pending ? 'Salvando…' : r ? 'Atualizar' : 'Salvar resposta'}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export function CompleteDialog({
  action,
  inspectionId,
  observations,
  pendingIssues,
}: {
  action: Action;
  inspectionId: string;
  observations: string | null;
  pendingIssues: string | null;
}) {
  return (
    <FormDialog
      action={action}
      title="Concluir inspeção"
      description="Depois de concluída, a inspeção não pode mais ser alterada. As perguntas obrigatórias precisam estar respondidas."
      triggerLabel="Concluir"
      triggerVariant="primary"
      submitLabel="Concluir inspeção"
      hidden={{ id: inspectionId }}
    >
      {(kit) => (
        <>
          <KitSelect
            kit={kit}
            name="result"
            label="Resultado"
            required
            options={INSPECTION_RESULTS}
            initial="conforme"
          />
          <KitTextarea kit={kit} name="observations" label="Observações" initial={observations} />
          <KitTextarea kit={kit} name="pendingIssues" label="Pendências" initial={pendingIssues} />
        </>
      )}
    </FormDialog>
  );
}

export function RescheduleDialog({
  action,
  inspectionId,
  start,
  end,
}: {
  action: Action;
  inspectionId: string;
  start: string;
  end: string;
}) {
  return (
    <FormDialog
      action={action}
      title="Reagendar inspeção"
      triggerLabel="Reagendar"
      submitLabel="Reagendar"
      hidden={{ id: inspectionId }}
    >
      {(kit) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <KitInput
              kit={kit}
              name="scheduledStart"
              label="Novo início"
              type="datetime-local"
              required
              initial={start}
            />
            <KitInput
              kit={kit}
              name="scheduledEnd"
              label="Fim previsto"
              type="datetime-local"
              initial={end}
            />
          </div>
          <KitReason kit={kit} />
        </>
      )}
    </FormDialog>
  );
}

export function NotesDialog({
  action,
  inspectionId,
  observations,
  pendingIssues,
}: {
  action: Action;
  inspectionId: string;
  observations: string | null;
  pendingIssues: string | null;
}) {
  return (
    <FormDialog
      action={action}
      title="Anotações da inspeção"
      triggerLabel="Editar"
      triggerVariant="ghost"
      submitLabel="Salvar"
      hidden={{ id: inspectionId }}
    >
      {(kit) => (
        <>
          <KitTextarea kit={kit} name="observations" label="Observações" initial={observations} />
          <KitTextarea kit={kit} name="pendingIssues" label="Pendências" initial={pendingIssues} />
        </>
      )}
    </FormDialog>
  );
}
