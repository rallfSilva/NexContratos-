import { Badge, Card, CardHeader, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { api } from '@/lib/api';

export const metadata = { title: 'Saúde · Painel NexMind' };
export const dynamic = 'force-dynamic';

interface Health {
  checkedAt: string;
  checks: {
    key: string;
    label: string;
    status: 'up' | 'warn' | 'down' | 'not_configured';
    latencyMs: number | null;
    detail: string;
  }[];
  queues:
    { name: string; waiting: number; active: number; delayed: number; failed: number }[] | null;
  pncp: { tenantsChecked: number; ok: number; failed: number; lastCheckAt: string | null };
  ai: { requests24h: number; errors24h: number; lastErrorAt: string | null };
  notMonitored: { label: string; detail: string }[];
}

const STATUS = {
  up: { label: 'Funcionando', tone: 'ok' },
  warn: { label: 'Atenção', tone: 'warn' },
  down: { label: 'Fora do ar', tone: 'critical' },
  not_configured: { label: 'Não configurado', tone: 'neutral' },
} as const;

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : 'nunca';

export default async function HealthPage() {
  const h = await api<Health>('/v1/platform/health');
  return (
    <>
      <PageHeader
        title="Saúde da plataforma"
        description={`Checagem ao vivo feita em ${when(h.checkedAt)}. Recarregue a página para checar de novo.`}
      />
      <Card>
        <CardHeader title="Serviços" />
        <Table>
          <caption className="sr-only">Serviços checados</caption>
          <thead>
            <tr>
              <Th>Serviço</Th>
              <Th>Situação</Th>
              <Th>Tempo de resposta</Th>
              <Th>Detalhe</Th>
            </tr>
          </thead>
          <tbody>
            {h.checks.map((c) => (
              <tr key={c.key}>
                <Td>{c.label}</Td>
                <Td>
                  <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
                </Td>
                <Td className="tabular-nums">{c.latencyMs === null ? '—' : `${c.latencyMs} ms`}</Td>
                <Td className="text-xs">{c.detail}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Filas do worker"
            description="Lidas do Redis no momento da checagem."
          />
          {h.queues === null ? (
            <p className="p-5 text-sm text-fg-muted">Não foi possível ler as filas.</p>
          ) : (
            <Table>
              <caption className="sr-only">Filas</caption>
              <thead>
                <tr>
                  <Th>Fila</Th>
                  <Th>Aguardando</Th>
                  <Th>Em execução</Th>
                  <Th>Atrasadas</Th>
                  <Th>Com falha</Th>
                </tr>
              </thead>
              <tbody>
                {h.queues.map((q) => (
                  <tr key={q.name}>
                    <Td className="font-mono text-xs">{q.name}</Td>
                    <Td className="tabular-nums">{q.waiting}</Td>
                    <Td className="tabular-nums">{q.active}</Td>
                    <Td className="tabular-nums">{q.delayed}</Td>
                    <Td className="tabular-nums">
                      {q.failed > 0 ? <Badge tone="warn">{q.failed}</Badge> : 0}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader title="Integrações e IA" />
          <dl className="grid grid-cols-2 gap-4 p-5 text-sm">
            <div>
              <dt className="text-fg-muted">PNCP: última checagem por órgão</dt>
              <dd>
                {h.pncp.ok} ok, {h.pncp.failed} com falha ({h.pncp.tenantsChecked} órgão(s))
              </dd>
            </div>
            <div>
              <dt className="text-fg-muted">PNCP: checagem mais recente</dt>
              <dd>{when(h.pncp.lastCheckAt)}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">NexMind AI: chamadas em 24 h</dt>
              <dd className="tabular-nums">{h.ai.requests24h}</dd>
            </div>
            <div>
              <dt className="text-fg-muted">NexMind AI: erros em 24 h</dt>
              <dd className="tabular-nums">
                {h.ai.errors24h}
                {h.ai.lastErrorAt ? ` (último em ${when(h.ai.lastErrorAt)})` : ''}
              </dd>
            </div>
          </dl>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Não monitorado"
          description="Sem medição nesta fase. Fica a cargo da infraestrutura."
        />
        <ul className="divide-y divide-line">
          {h.notMonitored.map((n) => (
            <li key={n.label} className="px-5 py-3 text-sm">
              <p className="font-medium">{n.label}</p>
              <p className="text-fg-muted">{n.detail}</p>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
