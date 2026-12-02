import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';

export const metadata = { title: 'Logs de acesso · NexContratos' };

const EVENTS: Record<string, { label: string; tone: 'ok' | 'warn' | 'critical' | 'info' }> = {
  login: { label: 'Entrada', tone: 'ok' },
  logout: { label: 'Saída', tone: 'info' },
  login_failed: { label: 'Falha de acesso', tone: 'critical' },
  token_refresh: { label: 'Renovação de sessão', tone: 'info' },
  support_access: { label: 'Acesso do suporte', tone: 'warn' },
};

export default async function AccessLogsPage() {
  const result = await load(() =>
    api<{
      items: {
        id: string;
        userId: string | null;
        event: string;
        ip: string | null;
        occurredAt: string;
      }[];
    }>('/v1/access-logs?limit=100'),
  );
  if (result.error) return <Problem error={result.error} />;

  return (
    <>
      <PageHeader
        title="Logs de acesso"
        description="Entradas, saídas e tentativas de acesso ao órgão."
      />
      <Card>
        {result.data.items.length === 0 ? (
          <EmptyState title="Nenhum acesso registrado" />
        ) : (
          <Table>
            <caption className="sr-only">Acessos ao órgão</caption>
            <thead>
              <tr>
                <Th>Quando</Th>
                <Th>Evento</Th>
                <Th>IP</Th>
              </tr>
            </thead>
            <tbody>
              {result.data.items.map((l) => {
                const ev = EVENTS[l.event] ?? { label: l.event, tone: 'info' as const };
                return (
                  <tr key={l.id}>
                    <Td className="whitespace-nowrap">{formatDateTime(l.occurredAt)}</Td>
                    <Td>
                      <Badge tone={ev.tone}>{ev.label}</Badge>
                    </Td>
                    <Td className="font-mono text-xs">{l.ip ?? '—'}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
