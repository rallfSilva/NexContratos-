'use client';

import { OBJECT_TYPES, type ChecklistTemplateSummary } from '@nexmind/contracts';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

function ObjectTypes({ selected }: { selected: string[] }) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium text-fg">Tipos de objeto</legend>
      <div className="grid gap-1 sm:grid-cols-2">
        {Object.entries(OBJECT_TYPES).map(([k, l]) => (
          <label key={k} className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="objectTypes"
              value={k}
              defaultChecked={selected.includes(k)}
            />
            {l}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function NewTemplateDialog({ action }: { action: Action }) {
  return (
    <FormDialog
      action={action}
      title="Novo roteiro"
      triggerLabel="Novo roteiro"
      triggerVariant="primary"
      submitLabel="Criar"
    >
      {(kit) => (
        <>
          <KitInput kit={kit} name="name" label="Nome" required />
          <KitTextarea kit={kit} name="description" label="Descrição" />
          <ObjectTypes selected={[]} />
        </>
      )}
    </FormDialog>
  );
}

export function EditTemplateDialog({ action, t }: { action: Action; t: ChecklistTemplateSummary }) {
  return (
    <FormDialog
      action={action}
      title="Dados do roteiro"
      triggerLabel="Editar dados"
      triggerVariant="ghost"
      submitLabel="Salvar"
      hidden={{ id: t.id }}
    >
      {(kit) => (
        <>
          <KitInput kit={kit} name="name" label="Nome" required initial={t.name} />
          <KitTextarea kit={kit} name="description" label="Descrição" initial={t.description} />
          <ObjectTypes selected={t.objectTypes} />
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="active" defaultChecked={t.active} />
            Ativo (aparece ao agendar inspeções)
          </label>
        </>
      )}
    </FormDialog>
  );
}

export function DuplicateDialog({ action, t }: { action: Action; t: ChecklistTemplateSummary }) {
  return (
    <FormDialog
      action={action}
      title="Duplicar roteiro"
      description="Cria um roteiro novo do órgão com as perguntas da versão publicada, para adaptar."
      triggerLabel="Duplicar"
      triggerVariant="secondary"
      submitLabel="Duplicar"
      hidden={{ id: t.id }}
    >
      {(kit) => (
        <KitInput
          kit={kit}
          name="name"
          label="Nome do novo roteiro"
          required
          initial={`${t.name} (cópia)`}
        />
      )}
    </FormDialog>
  );
}
