import { PORTAL_PROFILE_LABELS, type PortalContractSummary } from '@nexmind/contracts';
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { api } from '@/lib/api';
import { contractStatus, formatDate } from '@/lib/format';

export const metadata = { title: 'Contratos · Portal do Contratado' };

export default async function ContractsPage() {
  const { items } = await api<{ items: PortalContractSummary[] }>('/v1/portal/contracts');
  return (
    <>
      <PageHeader
        title="Contratos"
        description="Só aparecem os contratos que o órgão liberou para você, enquanto o acesso estiver em vigor."
      />
      <Card>
        {items.length === 0 ? (
          <EmptyState
            title="Nenhum contrato liberado"
            description="Procure o gestor do contrato no órgão para pedir o acesso."
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th>Contrato</Th>
                  <Th>Objeto</Th>
                  <Th>Vigência</Th>
                  <Th>Situação</Th>
                  <Th>Seu perfil</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id}>
                    <Td>
                      <Link href={`/contratos/${c.id}`} className="font-medium underline">
                        {c.number}
                      </Link>
                    </Td>
                    <Td className="max-w-md">
                      <span className="line-clamp-2">{c.object}</span>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {formatDate(c.startsOn)} a {formatDate(c.endsOn)}
                    </Td>
                    <Td>
                      <Badge tone={c.status === 'active' ? 'ok' : 'neutral'}>
                        {contractStatus(c.status)}
                      </Badge>
                    </Td>
                    <Td>
                      {PORTAL_PROFILE_LABELS[c.profile]}
                      {c.grantValidUntil ? (
                        <span className="block text-xs text-fg-muted">
                          até {formatDate(c.grantValidUntil)}
                        </span>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>
    </>
  );
}
