import type { ReportDelivery } from '@nexmind/contracts';
import { Badge, Card, EmptyState, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';

export const metadata = { title: 'Relatórios recebidos · NexContratos' };

const STATUS = {
  pendente: ['Gerando', 'info'],
  entregue: ['Disponível', 'ok'],
  falhou: ['Falhou', 'critical'],
  sem_permissao: ['Sem permissão', 'warn'],
} as const;

/** Relatórios agendados recebidos (o arquivo tem o alcance de quem recebe). */
export default async function DeliveriesPage() {
  const res = await load(() => api<ReportDelivery[]>('/v1/report-deliveries'));
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Central de relatórios', href: '/inteligencia/relatorios' },
          { label: 'Recebidos' },
        ]}
      />
      <PageHeader
        title="Relatórios recebidos"
        description="Arquivos gerados pelos agendamentos em que você é destinatário, com os dados que o seu perfil pode ver no momento da geração."
      />
      {res.error ? (
        <Problem error={res.error} />
      ) : (
        <Card>
          {res.data.length === 0 ? (
            <EmptyState title="Nenhum relatório recebido" />
          ) : (
            <ul className="divide-y divide-line" data-testid="deliveries">
              {res.data.map((d) => (
                <li
                  key={d.id}
                  className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm"
                >
                  <div>
                    <p className="font-medium">{d.schedule.name}</p>
                    <p className="text-fg-muted">
                      {formatDateTime(d.deliveredAt ?? d.createdAt)}
                      {d.rows !== null ? ` · ${d.rows} registro(s)` : ''}
                      {d.reason ? ` · ${d.reason}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge tone={STATUS[d.status][1]}>{STATUS[d.status][0]}</Badge>
                    {d.status === 'entregue' ? (
                      <a
                        href={`/inteligencia/relatorios/entregas/${d.id}/arquivo`}
                        className="text-primary hover:underline"
                      >
                        Baixar {d.fileName ?? 'arquivo'}
                      </a>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
