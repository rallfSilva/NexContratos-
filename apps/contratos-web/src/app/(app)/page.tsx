import type {
  DashboardAlert,
  DashboardAlerts,
  DashboardSummary,
  RecentActivity,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, Icon, type IconName, PageHeader } from '@nexmind/ui';
import { StatCard } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { activityLabel } from '@/lib/activity';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { getMe } from '@/lib/me';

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
  const [summary, alerts, activity] = await Promise.all([
    load(() => api<DashboardSummary>('/v1/dashboard/summary')),
    load(() => api<DashboardAlerts>('/v1/dashboard/alerts')),
    load(() => api<RecentActivity>('/v1/dashboard/recent-activity')),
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

      {summary.data ? (
        <Card className="mt-6">
          <CardHeader
            title="Indicadores contratuais"
            description="Aparecem com o módulo de contratos. Nenhum valor é exibido antes de haver dados reais."
          />
          <ul
            className="grid gap-2 p-5 sm:grid-cols-2 lg:grid-cols-3"
            data-testid="contract-indicators"
          >
            {summary.data.contracts.map((i) => (
              <li
                key={i.key}
                className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-sm"
              >
                <span className="text-fg-muted">{i.label}</span>
                <span className="flex items-center gap-1 text-xs text-fg-subtle">
                  <Icon name="lock" size={14} />
                  Em breve
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
