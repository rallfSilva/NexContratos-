import type { PortalCommunication } from '@nexmind/contracts';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { CommunicationBadges } from '@/components/communication-badges';
import { api } from '@/lib/api';
import { communicationKind, formatDate, formatDateTime } from '@/lib/format';

export const metadata = { title: 'Comunicações · Portal do Contratado' };

export default async function CommunicationsPage() {
  const { items } = await api<{ items: PortalCommunication[] }>('/v1/portal/communications');
  const pending = items.filter((c) => c.pending).length;
  return (
    <>
      <PageHeader
        title="Comunicações"
        description={
          pending > 0
            ? `${pending} ${pending === 1 ? 'comunicação precisa' : 'comunicações precisam'} da sua ciência ou resposta.`
            : 'Comunicações que o órgão enviou pelo portal e manifestações da sua empresa.'
        }
      />
      <Card>
        {items.length === 0 ? (
          <EmptyState
            title="Nenhuma comunicação"
            description="Quando o órgão enviar uma comunicação pelo portal, ela aparece aqui."
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <Th>Comunicação</Th>
                  <Th>Contrato</Th>
                  <Th>Enviada em</Th>
                  <Th>Prazo de resposta</Th>
                  <Th>Situação</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id}>
                    <Td>
                      <Link href={`/comunicacoes/${c.id}`} className="font-medium underline">
                        {c.code} · {c.subject}
                      </Link>
                      <span className="block text-xs text-fg-muted">
                        {communicationKind(c.kind, c.origin)}
                        {c.occurrence ? ` · ocorrência ${c.occurrence.code}` : ''}
                      </span>
                    </Td>
                    <Td className="whitespace-nowrap">
                      <Link href={`/contratos/${c.contractId}`} className="underline">
                        {c.contractNumber}
                      </Link>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {c.sentAt ? formatDateTime(c.sentAt) : '—'}
                    </Td>
                    <Td className="whitespace-nowrap">{formatDate(c.responseDueOn)}</Td>
                    <Td>
                      <CommunicationBadges c={c} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-xs text-fg-muted">
        A comunicação pelo portal não substitui intimação ou notificação formal quando o
        procedimento exigir outro meio.
      </p>
    </>
  );
}
