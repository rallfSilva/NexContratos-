import { DOCUMENT_FINAL_DESTINATIONS, type DocumentCategory } from '@nexmind/contracts';
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { DOC_READ, DOC_RETENTION } from '@/lib/documents-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createCategory, toggleCategory } from './actions';

export const metadata = { title: 'Categorias e temporalidade · NexContratos' };

const years = (n: number | null) => (n === null ? '—' : `${n} ano${n === 1 ? '' : 's'}`);

/** Categorias e tabela de temporalidade (fase 10, tela 6). */
export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string }>;
}) {
  const { ok } = await searchParams;
  const me = await getMe();
  if (!can(me, DOC_READ)) return <Denied />;
  const manage = can(me, DOC_RETENTION);
  const categories = await load(() =>
    api<{ items: DocumentCategory[] }>('/v1/document-categories'),
  );
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Gestão documental', href: '/documentos' }, { label: 'Categorias' }]}
      />
      <PageHeader
        title="Categorias e temporalidade"
        description="Cada categoria define a guarda (fases corrente e intermediária), a destinação final e a antecedência do aviso de vencimento. Nada é eliminado sem listagem aprovada."
      />
      <Flash message={ok ? 'Categoria salva.' : null} />
      {categories.error ? (
        <Problem error={categories.error} />
      ) : (
        <Card className="mb-6">
          {categories.data.items.length === 0 ? (
            <EmptyState title="Nenhuma categoria" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <thead>
                  <tr>
                    <Th>Categoria</Th>
                    <Th>Classificação</Th>
                    <Th>Corrente</Th>
                    <Th>Intermediária</Th>
                    <Th>Destinação</Th>
                    <Th>Aviso</Th>
                    <Th className="text-right">Documentos</Th>
                    <Th>Situação</Th>
                  </tr>
                </thead>
                <tbody>
                  {categories.data.items.map((c) => (
                    <tr key={c.id}>
                      <Td>
                        <p className="font-medium">{c.name}</p>
                        <p className="text-xs text-fg-muted">
                          {c.code}
                          {c.isSystem ? ' · padrão' : ''}
                        </p>
                        {c.retentionBasis ? (
                          <p className="text-xs text-fg-subtle">{c.retentionBasis}</p>
                        ) : null}
                      </Td>
                      <Td>{c.classificationCode ?? '—'}</Td>
                      <Td>{years(c.currentRetentionYears)}</Td>
                      <Td>{years(c.intermediateRetentionYears)}</Td>
                      <Td>
                        {c.finalDestination ? DOCUMENT_FINAL_DESTINATIONS[c.finalDestination] : '—'}
                      </Td>
                      <Td>{c.expiryAlertDays ? `${c.expiryAlertDays} dias` : '30 dias'}</Td>
                      <Td className="text-right tabular-nums">{c.documents}</Td>
                      <Td>
                        <Badge tone={c.active ? 'ok' : 'neutral'}>
                          {c.active ? 'Ativa' : 'Inativa'}
                        </Badge>
                        {manage && !c.isSystem ? (
                          <ActionForm
                            action={toggleCategory}
                            hidden={{ id: c.id, active: c.active ? 'false' : 'true' }}
                            submitLabel={c.active ? 'Desativar' : 'Ativar'}
                            variant="ghost"
                          />
                        ) : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      )}
      {manage ? (
        <Card>
          <CardHeader title="Nova categoria" />
          <ActionForm
            action={createCategory}
            submitLabel="Cadastrar categoria"
            className="space-y-4 p-5"
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Código" htmlFor="code" hint="Minúsculas, sem espaço.">
                <input id="code" name="code" className={inputClass} />
              </Field>
              <Field label="Nome" htmlFor="name">
                <input id="name" name="name" className={inputClass} />
              </Field>
              <Field label="Código de classificação" htmlFor="classificationCode">
                <input id="classificationCode" name="classificationCode" className={inputClass} />
              </Field>
              <Field label="Fase corrente (anos)" htmlFor="currentRetentionYears">
                <input
                  id="currentRetentionYears"
                  name="currentRetentionYears"
                  inputMode="numeric"
                  className={inputClass}
                />
              </Field>
              <Field label="Fase intermediária (anos)" htmlFor="intermediateRetentionYears">
                <input
                  id="intermediateRetentionYears"
                  name="intermediateRetentionYears"
                  inputMode="numeric"
                  className={inputClass}
                />
              </Field>
              <Field label="Destinação final" htmlFor="finalDestination">
                <select id="finalDestination" name="finalDestination" className={inputClass}>
                  <option value="">A definir</option>
                  {Object.entries(DOCUMENT_FINAL_DESTINATIONS).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Aviso de vencimento (dias)" htmlFor="expiryAlertDays">
                <input
                  id="expiryAlertDays"
                  name="expiryAlertDays"
                  inputMode="numeric"
                  className={inputClass}
                />
              </Field>
              <Field label="Fundamento da temporalidade" htmlFor="retentionBasis">
                <input id="retentionBasis" name="retentionBasis" className={inputClass} />
              </Field>
            </div>
            <Field label="Descrição" htmlFor="description">
              <textarea id="description" name="description" rows={2} className={inputClass} />
            </Field>
          </ActionForm>
        </Card>
      ) : null}
    </>
  );
}
