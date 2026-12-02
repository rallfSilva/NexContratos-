import { UNIT_KINDS, UNIT_STATUS, type Organization, type OrgUnit } from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
} from '@nexmind/ui';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatCnpj } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { flattenTree } from './tree';

export const metadata = { title: 'Estrutura organizacional · NexContratos' };

export default async function UnitsPage({
  searchParams,
}: {
  searchParams: Promise<{ entidade?: string; situacao?: string }>;
}) {
  const { entidade = '', situacao = 'active' } = await searchParams;
  const qs = new URLSearchParams();
  if (situacao in UNIT_STATUS) qs.set('status', situacao);
  const [me, result] = await Promise.all([
    getMe(),
    load(() =>
      Promise.all([
        api<{ items: Organization[] }>('/v1/organizations'),
        api<{ items: OrgUnit[] }>(`/v1/org-units?${qs}`),
      ]),
    ),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const [orgs, units] = result.data;
  const shown = orgs.items.filter((o) => !entidade || o.id === entidade);
  const canCreate = can(me, 'core:org_unit:create');

  return (
    <>
      <PageHeader
        title="Estrutura organizacional"
        description="Secretarias, departamentos, coordenadorias, divisões e setores de cada entidade. A lotação dos servidores e o alcance dos perfis seguem esta árvore."
        action={
          canCreate ? (
            <Link
              href={entidade ? `/unidades/nova?entidade=${entidade}` : '/unidades/nova'}
              className={buttonClass('primary')}
            >
              Nova unidade
            </Link>
          ) : null
        }
      />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Entidade" htmlFor="entidade">
          <select id="entidade" name="entidade" defaultValue={entidade} className={inputClass}>
            <option value="">Todas</option>
            {orgs.items.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            {Object.entries(UNIT_STATUS).map(([k, label]) => (
              <option key={k} value={k}>
                {label === 'Ativa' ? 'Ativas' : 'Arquivadas'}
              </option>
            ))}
            <option value="todas">Todas</option>
          </select>
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>

      {shown.length === 0 ? (
        <Card>
          <EmptyState title="Nenhuma entidade encontrada" />
        </Card>
      ) : (
        <div className="space-y-5">
          {shown.map((org) => {
            const tree = flattenTree(units.items.filter((u) => u.organizationId === org.id));
            return (
              <Card key={org.id}>
                <CardHeader
                  title={org.name}
                  description={`CNPJ ${formatCnpj(org.cnpj)}`}
                  action={
                    <Link
                      href={`/instituicoes/${org.id}`}
                      className="text-sm text-fg-muted underline-offset-2 hover:underline"
                    >
                      Dados da entidade
                    </Link>
                  }
                />
                {tree.length === 0 ? (
                  <EmptyState
                    title="Nenhuma unidade nesta situação"
                    {...(canCreate
                      ? { description: 'Use “Nova unidade” para montar a estrutura.' }
                      : {})}
                  />
                ) : (
                  <ul className="divide-y divide-line" aria-label={`Unidades de ${org.name}`}>
                    {tree.map((u) => (
                      <li
                        key={u.id}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm"
                        style={{ paddingLeft: `${1.25 + u.depth * 1.5}rem` }}
                      >
                        {u.depth > 0 ? (
                          <span aria-hidden="true" className="text-fg-subtle">
                            └
                          </span>
                        ) : null}
                        <Link
                          href={`/unidades/${u.id}`}
                          className="font-medium text-heading underline-offset-2 hover:underline"
                        >
                          {u.name}
                        </Link>
                        {u.acronym ? <span className="text-fg-muted">({u.acronym})</span> : null}
                        <span className="text-fg-muted">
                          {UNIT_KINDS[u.kind as keyof typeof UNIT_KINDS] ?? u.kind}
                        </span>
                        {u.isManagingUnit ? <Badge tone="info">Unidade gestora</Badge> : null}
                        {u.status !== 'active' ? <Badge tone="neutral">Arquivada</Badge> : null}
                        <span className="ml-auto text-xs text-fg-muted tabular-nums">
                          {u.memberCount} servidor{u.memberCount === 1 ? '' : 'es'} lotado
                          {u.memberCount === 1 ? '' : 's'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
