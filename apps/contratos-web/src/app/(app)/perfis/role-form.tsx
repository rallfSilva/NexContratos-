'use client';

import type { Permission } from '@nexmind/contracts';
import { Badge, Button } from '@nexmind/ui';
import { Input, Textarea } from '@nexmind/ui/next';
import { useActionState, useMemo, useState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

/**
 * Perfil e matriz de permissões agrupada por módulo. Permissões travadas (as que mantêm o
 * administrador no controle do órgão) aparecem marcadas e não podem ser desmarcadas.
 */
export function RoleForm({
  action,
  catalog,
  initial,
  locked = [],
  readOnly = false,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  catalog: Permission[];
  initial: {
    id?: string;
    name?: string;
    description?: string | null;
    isSystem?: boolean;
    permissions?: string[];
  };
  locked?: string[];
  readOnly?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const err = (k: string) => state.fieldErrors?.[k];
  const [selected, setSelected] = useState(
    () =>
      new Set(state.values?.permissions?.split(',').filter(Boolean) ?? initial.permissions ?? []),
  );
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => {
    const map = new Map<string, { name: string; enabled: boolean; items: Permission[] }>();
    for (const p of catalog) {
      const g = map.get(p.moduleCode) ?? {
        name: p.moduleName,
        enabled: p.moduleEnabled,
        items: [],
      };
      g.items.push(p);
      map.set(p.moduleCode, g);
    }
    return [...map.entries()];
  }, [catalog]);
  const q = filter.trim().toLowerCase();
  const toggle = (code: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(code);
    else next.delete(code);
    setSelected(next);
  };

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <FormMessage message={state.message} />
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      {initial.isSystem ? <input type="hidden" name="system" value="true" /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Nome do perfil"
          name="name"
          required
          error={err('name')}
          {...(initial.isSystem ? { hint: 'Perfis padrão do sistema mantêm o nome.' } : {})}
        >
          <Input
            id="name"
            name="name"
            defaultValue={state.values?.name ?? initial.name ?? ''}
            disabled={initial.isSystem || readOnly}
            {...invalid('name', err('name'))}
          />
        </FormField>
        <FormField label="Descrição" name="description" error={err('description')}>
          <Input
            id="description"
            name="description"
            defaultValue={state.values?.description ?? initial.description ?? ''}
            disabled={readOnly}
          />
        </FormField>
      </div>

      <fieldset>
        <legend className="text-sm font-semibold text-heading">
          Permissões <span className="font-normal text-fg-muted">({selected.size} marcadas)</span>
        </legend>
        {err('permissions') ? (
          <p className="mt-1 text-xs font-medium text-critical-fg" role="alert">
            {err('permissions')}
          </p>
        ) : null}
        <div className="mt-3 max-w-sm">
          <label htmlFor="filtro" className="sr-only">
            Filtrar permissões
          </label>
          <Input
            id="filtro"
            placeholder="Filtrar permissões…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <div className="mt-4 space-y-4">
          {groups.map(([code, g]) => {
            const items = g.items.filter(
              (p) => !q || p.code.includes(q) || p.description.toLowerCase().includes(q),
            );
            if (items.length === 0) return null;
            return (
              <section key={code} className="rounded-lg border border-line" aria-label={g.name}>
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-muted px-4 py-2">
                  <h3 className="text-sm font-semibold text-heading">{g.name}</h3>
                  {g.enabled ? null : <Badge tone="warn">Módulo não contratado</Badge>}
                </header>
                <ul className="divide-y divide-line">
                  {items.map((p) => {
                    const isLocked = locked.includes(p.code);
                    const on = isLocked || selected.has(p.code);
                    const id = `perm-${p.code.replaceAll(':', '-')}`;
                    return (
                      <li key={p.code} className="flex items-start gap-3 px-4 py-2.5">
                        <input
                          id={id}
                          type="checkbox"
                          name="permissions"
                          value={p.code}
                          checked={on}
                          disabled={isLocked || readOnly}
                          onChange={(e) => toggle(p.code, e.target.checked)}
                          className="mt-0.5 size-4 rounded border-line-strong"
                        />
                        {isLocked ? (
                          <input type="hidden" name="permissions" value={p.code} />
                        ) : null}
                        <label htmlFor={id} className="text-sm">
                          <span className="text-fg">{p.description}</span>
                          <span className="block font-mono text-xs text-fg-muted">
                            {p.code}
                            {p.requiresReason ? ' · exige motivo' : ''}
                            {isLocked ? ' · obrigatória para o administrador' : ''}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </fieldset>

      {readOnly ? null : (
        <>
          <FormField
            label="Motivo"
            name="reason"
            required
            error={err('reason')}
            hint="Mínimo de 10 caracteres. Fica registrado no histórico do perfil."
          >
            <Textarea
              id="reason"
              name="reason"
              defaultValue={state.values?.reason ?? ''}
              {...invalid('reason', err('reason'))}
            />
          </FormField>
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {pending ? 'Salvando…' : initial.id ? 'Salvar perfil' : 'Criar perfil'}
            </Button>
          </div>
        </>
      )}
    </form>
  );
}
