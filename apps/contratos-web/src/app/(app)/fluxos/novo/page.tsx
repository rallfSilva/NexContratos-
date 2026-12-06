import type { WorkflowDefinitionSummary } from '@nexmind/contracts';
import { Card, EmptyState, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { ActionForm } from '@/components/action-form';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { assigneeOptions } from '@/lib/assignees';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { startProcess } from '../actions';

export const metadata = { title: 'Iniciar processo · NexContratos' };

/** Inicia um processo administrativo avulso por um modelo publicado. */
export default async function StartProcessPage() {
  const me = await getMe();
  if (!can(me, 'contracts:workflow:start')) return <Denied />;
  const [defs, options] = await Promise.all([
    load(() => api<{ items: WorkflowDefinitionSummary[] }>('/v1/workflow-definitions')),
    assigneeOptions(),
  ]);
  if (defs.error) return <Problem error={defs.error} />;
  const usable = defs.data.items.filter(
    (d) => d.subject === 'processo' && d.active && d.publishedVersion !== null,
  );
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Fluxos de trabalho', href: '/fluxos' }, { label: 'Iniciar processo' }]}
      />
      <PageHeader
        title="Iniciar processo administrativo"
        description="O processo segue as etapas do modelo publicado, com responsável e prazo em cada uma. Para analisar um documento, use a aba Análise do próprio documento."
      />
      <Card className="p-5">
        {usable.length === 0 ? (
          <EmptyState title="Nenhum modelo de processo publicado" />
        ) : (
          <ActionForm action={startProcess} submitLabel="Iniciar processo">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Modelo" htmlFor="definitionId">
                <select id="definitionId" name="definitionId" className={inputClass}>
                  {usable.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Assunto" htmlFor="title">
                <input id="title" name="title" className={inputClass} />
              </Field>
              <Field label="Número do processo" htmlFor="processNumber">
                <input id="processNumber" name="processNumber" className={inputClass} />
              </Field>
              <Field label="Unidade" htmlFor="unitId">
                <select id="unitId" name="unitId" className={inputClass}>
                  <option value="">Não informada</option>
                  {options.units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="Valor (R$)"
                htmlFor="amount"
                hint="Usado nas etapas condicionadas a valor."
              >
                <input id="amount" name="amount" inputMode="decimal" className={inputClass} />
              </Field>
            </div>
            <Field label="Observações" htmlFor="notes">
              <textarea id="notes" name="notes" rows={3} className={inputClass} />
            </Field>
          </ActionForm>
        )}
      </Card>
    </>
  );
}
