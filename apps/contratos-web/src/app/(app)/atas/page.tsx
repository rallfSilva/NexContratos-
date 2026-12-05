import {
  PR_ROLES,
  PR_STATUSES,
  type PriceRegistrationListResult,
  type PriceRegistrationOverview,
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
import { Pagination, StatCard } from '@nexmind/ui/next';
import Link from 'next/link';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { PR_STATUS_TONE, prEndsLabel } from '@/lib/atas-ui';
import { formatDay, formatMoney } from '@/lib/contracts-ui';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ConsumptionChart, CountChart } from './atas-charts';

export const metadata = { title: 'Atas de registro de preços · NexContratos' };

const PAGE = 25;
const EXPIRING: Record<string, string> = {
  '30': 'Vencem em até 30 dias',
  '60': 'Vencem em até 60 dias',
  '90': 'Vencem em até 90 dias',
};

type Params = {
  busca?: string;
  situacao?: string;
  papel?: string;
  ano?: string;
  vencendo?: string;
  pagina?: string;
  ok?: string;
};

export default async function RegistrationsPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const params = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:price_registration:read')) return <Denied />;
  const { busca = '', situacao = '', papel = '', ano = '', vencendo = '' } = params;
  const page = Math.max(1, Number.parseInt(params.pagina ?? '1', 10) || 1);

  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE) });
  if (busca) qs.set('q', busca);
  if (situacao in PR_STATUSES) qs.set('status', situacao);
  if (papel in PR_ROLES) qs.set('role', papel);
  if (/^\d{4}$/.test(ano)) qs.set('year', ano);
  if (vencendo in EXPIRING) qs.set('expiringInDays', vencendo);
  const [overview, result] = await Promise.all([
    load(() => api<PriceRegistrationOverview>('/v1/price-registrations/overview')),
    load(() => api<PriceRegistrationListResult>(`/v1/price-registrations?${qs}`)),
  ]);
  const keep = { busca, situacao, papel, ano, vencendo };
  const hrefFor = (p: number) => listHref('/atas', keep, { pagina: String(p) });
  const filtered = Boolean(busca || situacao || papel || ano || vencendo);
  const showValues = can(me, 'contracts:price_registration:value_read');

  return (
    <>
      <PageHeader
        title="Atas de registro de preços"
        description="Atas que o órgão gerencia, das quais participa ou às quais aderiu, com saldos por item e por órgão."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/atas/pedidos" className={buttonClass('secondary')}>
              Pedidos
            </Link>
            {can(me, 'contracts:price_registration:export') ? (
              <Link href="/atas/relatorios" className={buttonClass('secondary')}>
                Relatórios
              </Link>
            ) : null}
            <Link href="/atas/configuracoes" className={buttonClass('secondary')}>
              Configurações
            </Link>
            {can(me, 'contracts:price_registration:create') ? (
              <Link href="/atas/novo" className={buttonClass('primary')}>
                Nova ata
              </Link>
            ) : null}
          </div>
        }
      />
      <Flash message={params.ok === 'excluida' ? 'Rascunho da ata excluído.' : null} />

      {overview.error ? <Problem error={overview.error} /> : <Panel data={overview.data} />}

      <h2 className="mt-8 mb-3 text-base font-semibold text-heading">Lista de atas</h2>
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Buscar por número, objeto ou fornecedor" htmlFor="busca">
          <input id="busca" name="busca" defaultValue={busca} className={inputClass} />
        </Field>
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(PR_STATUSES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Papel do órgão" htmlFor="papel">
          <select id="papel" name="papel" defaultValue={papel} className={inputClass}>
            <option value="">Todos</option>
            {Object.entries(PR_ROLES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Ano" htmlFor="ano">
          <input
            id="ano"
            name="ano"
            defaultValue={ano}
            inputMode="numeric"
            className={`${inputClass} w-24`}
          />
        </Field>
        <Field label="Vencimento" htmlFor="vencendo">
          <select id="vencendo" name="vencendo" defaultValue={vencendo} className={inputClass}>
            <option value="">Qualquer prazo</option>
            {Object.entries(EXPIRING).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
        {filtered ? (
          <Link href="/atas" className={buttonClass('ghost')}>
            Limpar
          </Link>
        ) : null}
      </form>

      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState
              title="Nenhuma ata encontrada"
              description={
                filtered ? 'Ajuste a busca ou os filtros.' : 'As atas cadastradas aparecem aqui.'
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table data-testid="atas-list">
                  <caption className="sr-only">Atas de registro de preços</caption>
                  <thead>
                    <tr>
                      <Th>Ata</Th>
                      <Th>Objeto</Th>
                      <Th>Papel</Th>
                      <Th>Vigência</Th>
                      <Th className="text-right">Itens</Th>
                      {showValues ? <Th className="text-right">Disponível</Th> : null}
                      <Th>Situação</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.data.items.map((r) => (
                      <tr key={r.id}>
                        <Td>
                          <Link
                            href={`/atas/${r.id}`}
                            className="font-medium text-primary hover:underline"
                          >
                            Ata {r.number}
                          </Link>
                          <p className="text-xs text-fg-muted">{r.managerName}</p>
                        </Td>
                        <Td className="max-w-md">
                          <p className="line-clamp-2">{r.object}</p>
                          {r.supplierNames.length ? (
                            <p className="text-xs text-fg-subtle">
                              {r.supplierNames.slice(0, 3).join(', ')}
                              {r.supplierNames.length > 3
                                ? ` e mais ${r.supplierNames.length - 3}`
                                : ''}
                            </p>
                          ) : null}
                        </Td>
                        <Td>{PR_ROLES[r.role]}</Td>
                        <Td className="tabular-nums">
                          {formatDay(r.startsOn)} a {formatDay(r.endsOn)}
                          {r.status === 'vigente' && r.daysToEnd !== null ? (
                            <p className="text-xs text-fg-muted">{prEndsLabel(r.daysToEnd)}</p>
                          ) : null}
                        </Td>
                        <Td className="text-right tabular-nums">{r.itemCount}</Td>
                        {showValues ? (
                          <Td className="text-right tabular-nums">
                            {formatMoney(r.availableValue)}
                          </Td>
                        ) : null}
                        <Td>
                          <Badge tone={PR_STATUS_TONE[r.status]}>{PR_STATUSES[r.status]}</Badge>
                          {!r.allowsAccession ? (
                            <p className="text-xs text-fg-subtle">sem adesão</p>
                          ) : null}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4">
                <p className="text-sm text-fg-muted">
                  {result.data.total} ata{result.data.total === 1 ? '' : 's'}
                </p>
                <Pagination
                  page={page}
                  pageCount={Math.ceil(result.data.total / PAGE)}
                  hrefFor={hrefFor}
                />
              </div>
            </>
          )}
        </Card>
      )}
    </>
  );
}

/** Painel: atas em vigor, vencimentos, pedidos em andamento e gráficos por situação e papel. */
function Panel({ data }: { data: PriceRegistrationOverview }) {
  const count = (s: string) => data.byStatus.find((x) => x.status === s)?.total ?? 0;
  const statusRows = data.byStatus
    .filter((s) => s.total > 0)
    .map((s) => ({ label: PR_STATUSES[s.status], total: s.total }));
  const roleRows = data.byRole
    .filter((r) => r.total > 0)
    .map((r) => ({ label: PR_ROLES[r.role], total: r.total }));
  return (
    <section aria-labelledby="atas-painel" className="space-y-6">
      <h2 id="atas-painel" className="sr-only">
        Painel das atas
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="atas-stats">
        <StatCard
          label="Atas vigentes"
          value={count('vigente')}
          hint={count('suspensa') ? `${count('suspensa')} suspensa(s)` : 'Nenhuma suspensa'}
          icon="clipboard"
          href="/atas?situacao=vigente"
        />
        <StatCard
          label="Vencem em 30 dias"
          value={data.expiring.in30}
          hint={`${data.expiring.in60} em 60 dias · ${data.expiring.in90} em 90 dias`}
          icon="alert"
          href="/atas?vencendo=30"
        />
        <StatCard
          label="Rascunhos"
          value={count('rascunho')}
          hint="Atas ainda não postas em vigor"
          icon="file-plus"
          href="/atas?situacao=rascunho"
        />
        <StatCard
          label="Pedidos em andamento"
          value={data.openRequests}
          hint="Adesões, remanejamentos, revisões e cancelamentos"
          icon="tasks"
          href="/atas/pedidos"
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <CountChart
          title="Atas por situação"
          description="Todas as atas visíveis para o seu perfil."
          rows={statusRows}
          testId="atas-by-status"
        />
        <CountChart
          title="Atas em vigor por papel do órgão"
          description="Vigentes e suspensas."
          rows={roleRows}
          testId="atas-by-role"
        />
      </div>
      {data.values ? (
        <ConsumptionChart
          rows={[
            {
              label: 'Atas em vigor',
              consumed: Number(data.values.consumed),
              available: Number(data.values.available),
              consumedText: formatMoney(data.values.consumed),
              availableText: formatMoney(data.values.available),
            },
          ]}
        />
      ) : null}
    </section>
  );
}
