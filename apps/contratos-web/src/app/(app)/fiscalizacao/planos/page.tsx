import {
  PLAN_STATUS,
  PLAN_VERSION_STATUS,
  PERIODICITIES,
  type PlanSummary,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Planos de fiscalização · NexContratos' };

const TONE = { rascunho: 'info', vigente: 'ok', encerrado: 'neutral' } as const;

export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string }>;
}) {
  const { situacao = '' } = await searchParams;
  const status = situacao in PLAN_STATUS ? situacao : '';
  const [me, result] = await Promise.all([
    getMe(),
    load(() =>
      api<{ items: PlanSummary[] }>(`/v1/inspection-plans${status ? `?status=${status}` : ''}`),
    ),
  ]);
  return (
    <>
      <Breadcrumb items={[{ label: 'Fiscalização', href: '/fiscalizacao' }, { label: 'Planos' }]} />
      <PageHeader
        title="Planos de fiscalização"
        description="O que será fiscalizado em cada contrato, com que frequência e por quem. Cada versão passa pela aprovação do gestor."
        action={
          can(me, 'contracts:inspection:plan_manage') ? (
            <Link href="/fiscalizacao/planos/novo" className={buttonClass('primary')}>
              Novo plano
            </Link>
          ) : null
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={status} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(PLAN_STATUS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState
              title="Nenhum plano de fiscalização"
              description="Os planos dos contratos que você acompanha aparecem aqui."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <caption className="sr-only">Planos de fiscalização</caption>
                <thead>
                  <tr>
                    <Th>Plano</Th>
                    <Th>Contrato</Th>
                    <Th>Versão vigente</Th>
                    <Th>Em andamento</Th>
                    <Th>Situação</Th>
                    <Th>Atualizado</Th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.items.map((p) => (
                    <tr key={p.id}>
                      <Td>
                        <Link
                          href={`/fiscalizacao/planos/${p.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {p.title}
                        </Link>
                      </Td>
                      <Td>{p.contractNumber}</Td>
                      <Td>
                        {p.currentVersion
                          ? `v${p.currentVersion.versionNumber} · ${PERIODICITIES[p.currentVersion.periodicity]}`
                          : '—'}
                      </Td>
                      <Td>
                        {p.openVersion
                          ? `v${p.openVersion.versionNumber} · ${PLAN_VERSION_STATUS[p.openVersion.status]}`
                          : '—'}
                      </Td>
                      <Td>
                        <Badge tone={TONE[p.status]}>{PLAN_STATUS[p.status]}</Badge>
                      </Td>
                      <Td className="whitespace-nowrap text-sm text-fg-muted">
                        {formatDateTime(p.updatedAt)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
