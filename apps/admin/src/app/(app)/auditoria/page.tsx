import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { api } from '@/lib/api';

export const metadata = { title: 'Auditoria · Painel NexMind' };

interface AuditPage {
  items: {
    sequence: number;
    occurredAt: string;
    action: string;
    entityType: string;
    entityId: string | null;
    tenant: { id: string; name: string } | null;
    member: { email: string; fullName: string } | null;
    reason: string | null;
  }[];
  nextCursor: number | null;
}

interface Verify {
  valid: boolean;
  checkedEvents: number;
  brokenSequence: number | null;
  reason: string | null;
}

const when = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

/** Trilha da equipe NexMind: imutável, encadeada e conferida a cada visita. */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ antes?: string; cliente?: string }>;
}) {
  const sp = await searchParams;
  const qs = new URLSearchParams({ limit: '50' });
  if (sp.antes) qs.set('before', sp.antes);
  if (sp.cliente) qs.set('tenantId', sp.cliente);
  const [page, verify] = await Promise.all([
    api<AuditPage>(`/v1/platform/audit?${qs}`),
    api<Verify>('/v1/platform/audit/verify'),
  ]);
  return (
    <>
      <PageHeader
        title="Auditoria da plataforma"
        description="Tudo o que a equipe NexMind alterou. Ações sobre um cliente também aparecem na auditoria do próprio órgão."
      />
      <Card className="mb-6">
        <div className="flex flex-wrap items-center gap-3 p-5 text-sm" data-testid="audit-verify">
          {verify.valid ? (
            <Badge tone="ok">Cadeia íntegra</Badge>
          ) : (
            <Badge tone="critical">Cadeia quebrada</Badge>
          )}
          <span>
            {verify.checkedEvents} eventos conferidos
            {verify.valid
              ? ''
              : `; primeiro problema no evento ${verify.brokenSequence}: ${verify.reason}`}
          </span>
        </div>
      </Card>
      <Card>
        <CardHeader title="Eventos" />
        {page.items.length === 0 ? (
          <EmptyState title="Nenhum evento" />
        ) : (
          <div className="overflow-x-auto">
            <Table aria-label="Eventos da auditoria da plataforma">
              <thead>
                <tr>
                  <Th>#</Th>
                  <Th>Quando</Th>
                  <Th>Quem</Th>
                  <Th>Ação</Th>
                  <Th>Cliente</Th>
                  <Th>Motivo</Th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((e) => (
                  <tr key={e.sequence}>
                    <Td className="tabular-nums">{e.sequence}</Td>
                    <Td className="whitespace-nowrap">{when.format(new Date(e.occurredAt))}</Td>
                    <Td>{e.member?.fullName ?? '—'}</Td>
                    <Td>
                      <code className="text-xs">{e.action}</code>
                    </Td>
                    <Td>
                      {e.tenant ? (
                        <Link href={`/clientes/${e.tenant.id}`}>{e.tenant.name}</Link>
                      ) : (
                        '—'
                      )}
                    </Td>
                    <Td className="max-w-md">{e.reason ?? '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
        {page.nextCursor ? (
          <div className="p-5 text-sm">
            <Link
              href={`/auditoria?antes=${page.nextCursor}${sp.cliente ? `&cliente=${sp.cliente}` : ''}`}
            >
              Eventos anteriores
            </Link>
          </div>
        ) : null}
      </Card>
    </>
  );
}
