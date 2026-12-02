import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Auditoria · NexContratos' };

interface AuditResponse {
  items: {
    sequence: number;
    occurredAt: string;
    actorUserId: string | null;
    action: string;
    entityType: string;
    reason: string | null;
    beforeData: unknown;
    afterData: unknown;
  }[];
  nextCursor: number | null;
}
interface Integrity {
  valid: boolean;
  checkedEvents: number;
  brokenSequence: number | null;
  reason: string | null;
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; verificar?: string }>;
}) {
  const { cursor, verificar } = await searchParams;
  const me = await getMe();
  const canVerify = can(me, 'core:audit:verify');

  const result = await load(() =>
    api<AuditResponse>(
      `/v1/audit?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),
  );
  const integrity =
    verificar && canVerify ? await load(() => api<Integrity>('/v1/audit/integrity')) : null;

  return (
    <>
      <PageHeader
        title="Trilha de auditoria"
        description="Registro de quem fez o quê, quando e por quê. Cada evento é encadeado ao anterior por hash: qualquer alteração posterior é detectada."
        action={
          canVerify ? (
            <Link href="/auditoria?verificar=1" className={buttonClass('secondary')}>
              Verificar integridade
            </Link>
          ) : undefined
        }
      />

      {integrity?.data ? (
        <Card
          className={
            integrity.data.valid
              ? 'mb-4 border-ok-line bg-ok-soft p-4'
              : 'mb-4 border-critical-line bg-critical-soft p-4'
          }
          role="status"
        >
          {integrity.data.valid ? (
            <p className="text-sm font-medium text-ok-fg" data-testid="integrity-result">
              ✓ Cadeia íntegra: {integrity.data.checkedEvents} eventos conferidos.
            </p>
          ) : (
            <p className="text-sm font-medium text-critical-fg" data-testid="integrity-result">
              ✕ Cadeia quebrada no evento {integrity.data.brokenSequence}: {integrity.data.reason}.
            </p>
          )}
        </Card>
      ) : null}
      {integrity?.error ? <Problem error={integrity.error} /> : null}

      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          <CardHeader title="Eventos" description="Do mais recente para o mais antigo." />
          {result.data.items.length === 0 ? (
            <EmptyState title="Nenhum evento registrado ainda" />
          ) : (
            <Table>
              <caption className="sr-only">Eventos de auditoria</caption>
              <thead>
                <tr>
                  <Th>Nº</Th>
                  <Th>Quando</Th>
                  <Th>Ação</Th>
                  <Th>Motivo</Th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((e) => (
                  <tr key={e.sequence}>
                    <Td className="tabular-nums">{e.sequence}</Td>
                    <Td className="whitespace-nowrap">{formatDateTime(e.occurredAt)}</Td>
                    <Td>
                      <Badge tone="info">{e.action}</Badge>
                      <p className="mt-1 text-xs text-fg-muted">{e.entityType}</p>
                    </Td>
                    <Td className="max-w-md text-fg-muted">{e.reason ?? '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {result.data.nextCursor ? (
            <div className="border-t border-line p-4">
              <Link
                href={`/auditoria?cursor=${result.data.nextCursor}`}
                className={buttonClass('secondary')}
              >
                Eventos mais antigos
              </Link>
            </div>
          ) : null}
        </Card>
      )}
    </>
  );
}
