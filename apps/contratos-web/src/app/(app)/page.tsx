import type {
  ContractsOverview,
  DashboardAlert,
  Indicator,
  DashboardAlerts,
  DashboardSummary,
  RecentActivity,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, Icon, type IconName, PageHeader } from '@nexmind/ui';
import { StatCard } from '@nexmind/ui/next';
import Link from 'next/link';
import { ContractsOverviewPanel } from '@/components/contracts-overview';
import { Problem } from '@/components/problem';
import { formatMoney } from '@/lib/contracts-ui';
import { activityLabel } from '@/lib/activity';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Painel · NexContratos' };

const INDICATOR_ICONS: Record<string, IconName> = {
  'users.active': 'users',
  'users.invited': 'user-check',
  'org.organizations': 'building',
  'org.units': 'building',
  'notifications.unread': 'bell',
  'security.failed_logins': 'shield',
};

const SEVERITY: Record<
  DashboardAlert['severity'],
  { label: string; tone: 'critical' | 'warn' | 'info' }
> = {
  critical: { label: 'Crítico', tone: 'critical' },
  warn: { label: 'Atenção', tone: 'warn' },
  info: { label: 'Informativo', tone: 'info' },
};

export default async function DashboardPage() {
  const me = await getMe();
  const firstName = (me.user.name ?? me.user.email ?? '').split(' ')[0];
  const readsContracts =
    can(me, 'contracts:contract:read') || can(me, 'contracts:contract:read_assigned');
  const [summary, alerts, activity, overview] = await Promise.all([
    load(() => api<DashboardSummary>('/v1/dashboard/summary')),
    load(() => api<DashboardAlerts>('/v1/dashboard/alerts')),
    load(() => api<RecentActivity>('/v1/dashboard/recent-activity')),
    readsContracts ? load(() => api<ContractsOverview>('/v1/contract-overview')) : null,
  ]);

  return (
    <>
      <PageHeader
        title={`Olá, ${firstName}`}
        description={`Visão geral de ${me.tenant.name}. Os números refletem o que existe hoje no sistema e o que o seu perfil pode ver.`}
      />

      <section aria-labelledby="dash-core">
        <h2 id="dash-core" className="sr-only">
          Indicadores do órgão
        </h2>
        {summary.error ? (
          <Problem error={summary.error} />
        ) : summary.data.core.length === 0 ? (
          <EmptyState
            title="Nenhum indicador para o seu perfil"
            description="Os indicadores aparecem conforme as permissões do seu perfil."
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="core-indicators">
            {summary.data.core.map((i) =>
              i.status === 'available' ? (
                <StatCard
                  key={i.key}
                  label={i.label}
                  value={i.value.toLocaleString('pt-BR')}
                  hint={i.hint ?? undefined}
                  icon={INDICATOR_ICONS[i.key]}
                  href={i.href ?? undefined}
                />
              ) : null,
            )}
          </div>
        )}
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Atenção do gestor"
            description="Pontos que pedem providência, calculados com os dados do órgão."
          />
          <div className="p-5">
            {alerts.error ? (
              <Problem error={alerts.error} />
            ) : alerts.data.items.length === 0 ? (
              <p className="text-sm text-fg-muted" data-testid="alerts-empty">
                Nenhum ponto de atenção no momento.
              </p>
            ) : (
              <ul className="space-y-3" data-testid="alerts">
                {alerts.data.items.map((a) => (
                  <li key={a.key} className="rounded-lg border border-line p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium uppercase text-fg-subtle">{a.type}</span>
                      <Badge tone={SEVERITY[a.severity].tone}>{SEVERITY[a.severity].label}</Badge>
                    </div>
                    <p className="mt-1 font-medium text-fg">{a.title}</p>
                    <p className="text-sm text-fg-muted">{a.description}</p>
                    {a.href ? (
                      <Link href={a.href} className="mt-2 inline-block text-sm text-primary">
                        Ver detalhes
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {alerts.data && alerts.data.unavailable.length > 0 ? (
              <details className="mt-4 text-sm text-fg-muted">
                <summary className="cursor-pointer">
                  Alertas contratuais previstos ({alerts.data.unavailable.length})
                </summary>
                <p className="mt-2">
                  Serão calculados quando o módulo de contratos for liberado:{' '}
                  {alerts.data.unavailable.join(', ')}.
                </p>
              </details>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Últimas movimentações"
            description={
              activity.data?.scope === 'own'
                ? 'Suas últimas ações registradas na trilha de auditoria.'
                : 'Últimas ações registradas na trilha de auditoria do órgão.'
            }
          />
          <div className="p-5">
            {activity.error ? (
              <Problem error={activity.error} />
            ) : activity.data.items.length === 0 ? (
              <p className="text-sm text-fg-muted">Nenhuma movimentação registrada ainda.</p>
            ) : (
              <ol className="space-y-3" data-testid="recent-activity">
                {activity.data.items.map((e) => (
                  <li key={e.sequence} className="flex gap-3 text-sm">
                    <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-hidden />
                    <div>
                      <p className="text-fg">
                        {e.actor ? <strong className="font-medium">{e.actor}</strong> : 'Sistema'}{' '}
                        <span className="text-fg-muted">
                          {activityLabel(e.action).toLowerCase()}
                        </span>
                      </p>
                      <p className="text-xs text-fg-subtle">{formatDateTime(e.occurredAt)}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Card>
      </div>

      {summary.data ? <ContractIndicators items={summary.data.contracts} /> : null}
      {overview?.data ? <ContractsOverviewPanel data={overview.data} /> : null}
    </>
  );
}

const CONTRACT_ICONS: Record<string, IconName> = {
  'contracts.total': 'contract',
  'contracts.active': 'check',
  'contracts.closed': 'folder',
  'contracts.suspended': 'alert',
  'contracts.expiring': 'tasks',
  'finance.global': 'banknote',
  'finance.updated': 'banknote',
};

/** Indicadores do módulo de contratos: os disponíveis com número, os demais com o motivo. */
function ContractIndicators({ items }: { items: Indicator[] }) {
  const available = items.filter((i) => i.status === 'available');
  const pending = items.filter((i) => i.status === 'unavailable');
  return (
    <section aria-labelledby="dash-contracts" className="mt-6">
      <h2 id="dash-contracts" className="mb-3 text-base font-semibold text-heading">
        Indicadores contratuais
      </h2>
      {available.length > 0 ? (
        <div
          className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          data-testid="contract-indicators-available"
        >
          {available.map((i) =>
            i.status === 'available' ? (
              <StatCard
                key={i.key}
                label={i.label}
                value={
                  i.format === 'currency'
                    ? formatMoney(i.amount ?? String(i.value))
                    : i.value.toLocaleString('pt-BR')
                }
                hint={i.hint ?? undefined}
                icon={CONTRACT_ICONS[i.key]}
                href={i.href ?? undefined}
              />
            ) : null,
          )}
        </div>
      ) : null}
      {pending.length > 0 ? (
        <Card>
          <CardHeader
            title={available.length > 0 ? 'Ainda sem dados' : 'Em breve'}
            description="Nenhum valor é exibido antes de haver dados reais."
          />
          <ul
            className="grid gap-2 p-5 sm:grid-cols-2 lg:grid-cols-3"
            data-testid="contract-indicators"
          >
            {pending.map((i) =>
              i.status === 'unavailable' ? (
                <li
                  key={i.key}
                  className="rounded-lg border border-dashed border-line px-3 py-2 text-sm"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-fg-muted">{i.label}</span>
                    <Icon name="lock" size={14} className="shrink-0 text-fg-subtle" />
                  </span>
                  <span className="mt-0.5 block text-xs text-fg-subtle">{i.reason}</span>
                </li>
              ) : null,
            )}
          </ul>
        </Card>
      ) : null}
    </section>
  );
}
