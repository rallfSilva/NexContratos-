import {
  ATTENTION_CATEGORY_LABELS,
  ATTENTION_LEVEL_LABELS,
  ATTENTION_STATUS_LABELS,
  type AttentionDashboard,
} from '@nexmind/contracts';
import {
  buttonClass,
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
import Link from 'next/link';
import { CountChart } from '@/components/count-chart';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Painel de pontos de atenção · NexContratos' };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Painel dos pontos de atenção no alcance da pessoa. */
export default async function AttentionDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ categoria?: string; de?: string; ate?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:attention:read') || !me.modules.includes('contracts.risks')) {
    return <Denied />;
  }
  const qs = new URLSearchParams();
  if (sp.categoria && sp.categoria in ATTENTION_CATEGORY_LABELS) qs.set('category', sp.categoria);
  if (sp.de && DATE.test(sp.de)) qs.set('from', sp.de);
  if (sp.ate && DATE.test(sp.ate)) qs.set('to', sp.ate);
  const res = await load(() => api<AttentionDashboard>(`/v1/attention-points/dashboard?${qs}`));
  return (
    <>
      <Breadcrumb items={[{ label: 'Pontos de atenção', href: '/riscos' }, { label: 'Painel' }]} />
      <PageHeader
        title="Painel de pontos de atenção"
        description="Quantidades no seu alcance. O período filtra pela data de abertura."
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Categoria" htmlFor="categoria">
          <select
            id="categoria"
            name="categoria"
            defaultValue={sp.categoria ?? ''}
            className={inputClass}
          >
            <option value="">Todas</option>
            {Object.entries(ATTENTION_CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Aberto de" htmlFor="de">
          <input id="de" name="de" type="date" defaultValue={sp.de ?? ''} className={inputClass} />
        </Field>
        <Field label="até" htmlFor="ate">
          <input
            id="ate"
            name="ate"
            type="date"
            defaultValue={sp.ate ?? ''}
            className={inputClass}
          />
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {res.error ? (
        <Problem error={res.error} />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <div className="p-5">
                <p className="text-sm text-fg-muted">Abertos e em tratamento</p>
                <p className="text-3xl font-semibold tabular-nums">{res.data.open}</p>
              </div>
            </Card>
            <Card>
              <div className="p-5">
                <p className="text-sm text-fg-muted">Tempo médio de tratamento</p>
                <p className="text-3xl font-semibold tabular-nums">
                  {res.data.averageTreatmentDays === null
                    ? '—'
                    : `${res.data.averageTreatmentDays.toLocaleString('pt-BR')} dias`}
                </p>
                {res.data.averageTreatmentDays === null ? (
                  <p className="text-xs text-fg-subtle">
                    Aparece com pelo menos 5 pontos resolvidos ({res.data.treatedCount} até agora).
                  </p>
                ) : null}
              </div>
            </Card>
            <Card>
              <div className="p-5">
                <p className="text-sm text-fg-muted">Resolvidos</p>
                <p className="text-3xl font-semibold tabular-nums">{res.data.treatedCount}</p>
              </div>
            </Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <CountChart
              title="Abertos por categoria"
              rows={res.data.byCategory.map((r) => ({
                label: ATTENTION_CATEGORY_LABELS[r.category],
                total: r.open,
              }))}
              unit={['ponto', 'pontos']}
            />
            <CountChart
              title="Abertos por nível"
              rows={res.data.byLevel.map((r) => ({
                label: ATTENTION_LEVEL_LABELS[r.level],
                total: r.open,
              }))}
              unit={['ponto', 'pontos']}
            />
            <CountChart
              title="Por situação"
              rows={res.data.byStatus.map((r) => ({
                label: ATTENTION_STATUS_LABELS[r.status],
                total: r.total,
              }))}
              unit={['ponto', 'pontos']}
            />
            <Card>
              <CardHeader title="Contratos com mais pontos abertos" />
              {res.data.topContracts.length === 0 ? (
                <EmptyState title="Nenhum contrato com ponto aberto" />
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {res.data.topContracts.map((c) => (
                    <li key={c.id} className="flex justify-between px-5 py-3">
                      <Link href={`/contratos/${c.id}`} className="text-primary hover:underline">
                        Contrato {c.number}
                      </Link>
                      <span className="tabular-nums">{c.open}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <Card>
            <CardHeader title="Evolução nos últimos 12 meses" />
            <Table>
              <thead>
                <tr>
                  <Th>Mês</Th>
                  <Th className="text-right">Abertos</Th>
                  <Th className="text-right">Encerrados</Th>
                </tr>
              </thead>
              <tbody>
                {res.data.evolution.map((m) => (
                  <tr key={m.month}>
                    <Td>{m.month.split('-').reverse().join('/')}</Td>
                    <Td className="text-right tabular-nums">{m.opened}</Td>
                    <Td className="text-right tabular-nums">{m.closed}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </div>
      )}
    </>
  );
}
