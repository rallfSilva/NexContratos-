import type { FieldPanel, MyDashboard, MyTaskList } from '@nexmind/contracts';
import { Badge, Card, CardHeader, Icon, PageHeader } from '@nexmind/ui';
import { StatCard } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { activityLabel } from '@/lib/activity';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { FieldPanelView } from './field-panel';

export const metadata = { title: 'Minha área · NexContratos' };

export default async function MyAreaPage() {
  const [result, panel, tasks] = await Promise.all([
    load(() => api<MyDashboard>('/v1/me/dashboard')),
    // O painel de campo só aparece para quem tem a fiscalização (o 403 apenas o esconde).
    load(() => api<FieldPanel>('/v1/me/field-panel')),
    load(() => api<MyTaskList>('/v1/my-tasks?group=pendentes')),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const d = result.data;

  return (
    <>
      <PageHeader
        title="Minha área"
        description="O que é seu neste órgão: o dia em campo, perfis, avisos e as suas últimas ações."
        action={
          <Link href="/instalar" className="text-sm underline">
            Instalar no celular
          </Link>
        }
      />

      {panel.data ? <FieldPanelView panel={panel.data} tasks={tasks.data ?? null} /> : null}

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label="Notificações não lidas"
          value={d.unreadNotifications.toLocaleString('pt-BR')}
          icon="bell"
          href="/notificacoes?status=unread"
        />
        <StatCard label="Perfis atribuídos" value={d.roles.length} icon="key" />
        <StatCard
          label="Suas ações registradas"
          value={d.recentActivity.length}
          hint="Últimas 10 na trilha de auditoria"
          icon="activity"
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Seus dados" />
          <dl className="grid gap-3 p-5 text-sm" data-testid="my-profile">
            <div>
              <dt className="text-fg-muted">Nome</dt>
              <dd className="font-medium text-fg">{d.user.name ?? 'Não informado'}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">E-mail</dt>
              <dd className="font-medium text-fg">{d.user.email ?? 'Não informado'}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">Perfis</dt>
              <dd>
                {d.roles.length === 0 ? (
                  <span className="text-fg-muted">Nenhum perfil atribuído.</span>
                ) : (
                  <ul className="mt-1 space-y-1">
                    {d.roles.map((r, idx) => (
                      <li key={`${r.name}-${idx}`} className="flex flex-wrap items-center gap-2">
                        <Badge tone="info">{r.name}</Badge>
                        <span className="text-xs text-fg-subtle">
                          {r.unit ?? r.organization ?? 'Todo o órgão'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardHeader
            title="Últimas notificações"
            action={
              <Link href="/notificacoes" className="text-sm text-primary">
                Ver todas
              </Link>
            }
          />
          <div className="p-5">
            {d.recentNotifications.length === 0 ? (
              <p className="text-sm text-fg-muted">Você não tem notificações.</p>
            ) : (
              <ul className="space-y-2" data-testid="my-notifications">
                {d.recentNotifications.map((n) => (
                  <li key={n.id} className="flex items-start justify-between gap-3 text-sm">
                    <div>
                      <p className={n.read ? 'text-fg-muted' : 'font-medium text-fg'}>{n.title}</p>
                      <p className="text-xs text-fg-subtle">{formatDateTime(n.createdAt)}</p>
                    </div>
                    {n.read ? null : <Badge tone="info">Nova</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Suas últimas ações" />
          <div className="p-5">
            {d.recentActivity.length === 0 ? (
              <p className="text-sm text-fg-muted">Nenhuma ação sua registrada ainda.</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {d.recentActivity.map((e) => (
                  <li key={e.sequence} className="flex justify-between gap-3">
                    <span className="text-fg">{activityLabel(e.action)}</span>
                    <span className="text-xs text-fg-subtle">{formatDateTime(e.occurredAt)}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Card>
      </div>

      {d.assignments !== null ? (
        <Card className="mt-6">
          <CardHeader
            title="Contratos sob sua responsabilidade"
            description="Contratos em que você tem designação vigente como gestor ou fiscal."
          />
          <div className="p-5">
            {d.assignments.length === 0 ? (
              <p className="text-sm text-fg-muted">Você não tem designação vigente.</p>
            ) : (
              <ul className="space-y-2" data-testid="my-assignments">
                {d.assignments.map((a) => (
                  <li
                    key={`${a.contractId}-${a.role}`}
                    className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-line p-3 text-sm"
                  >
                    <div>
                      <Link
                        href={`/contratos/${a.contractId}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {a.number}
                      </Link>
                      <p className="text-fg-muted">{a.object}</p>
                    </div>
                    <div className="text-right">
                      <Badge tone="info">{a.roleLabel}</Badge>
                      <p
                        className={
                          a.daysToEnd <= 90
                            ? 'mt-1 text-xs text-warn-fg'
                            : 'mt-1 text-xs text-fg-subtle'
                        }
                      >
                        vigência até {a.endsOn.split('-').reverse().join('/')}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      ) : null}

      <Card className="mt-6">
        <CardHeader
          title="Em breve na sua área"
          description="Estes blocos aparecem quando os módulos correspondentes forem liberados."
        />
        <ul className="grid gap-2 p-5 sm:grid-cols-2 lg:grid-cols-3" data-testid="my-unavailable">
          {d.unavailable.map((u) => (
            <li
              key={u.key}
              className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-sm"
            >
              <span className="text-fg-muted">{u.label}</span>
              <Icon name="lock" size={14} className="text-fg-subtle" />
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
