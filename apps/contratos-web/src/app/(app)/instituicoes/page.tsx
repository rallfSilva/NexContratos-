import { ORGANIZATION_KINDS, POWERS, REGISTRY_STATUS, type Organization } from '@nexmind/contracts';
import { Badge, buttonClass, Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatCnpj, REGISTRY_TONE } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Instituições · NexContratos' };

const label = <T extends Record<string, string>>(map: T, k: string | null) =>
  k ? (map[k as keyof T] ?? k) : '—';

export default async function OrganizationsPage() {
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: Organization[] }>('/v1/organizations')),
  ]);

  return (
    <>
      <PageHeader
        title="Instituições"
        description="Cada CNPJ do órgão é uma entidade contratante, com estrutura própria. Contratos, empenhos e o PNCP usam a entidade."
        action={
          can(me, 'core:organization:manage') ? (
            <Link href="/instituicoes/nova" className={buttonClass('primary')}>
              Nova entidade
            </Link>
          ) : null
        }
      />
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState title="Nenhuma entidade cadastrada" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <caption className="sr-only">Entidades do órgão</caption>
                <thead>
                  <tr>
                    <Th>Entidade</Th>
                    <Th>CNPJ</Th>
                    <Th>Natureza e poder</Th>
                    <Th className="text-right">Unidades</Th>
                    <Th>Situação</Th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.items.map((o) => (
                    <tr key={o.id}>
                      <Td>
                        <Link
                          href={`/instituicoes/${o.id}`}
                          className="font-medium text-heading underline-offset-2 hover:underline"
                        >
                          {o.name}
                        </Link>
                        <p className="text-xs text-fg-muted">{o.legalName}</p>
                      </Td>
                      <Td className="tabular-nums whitespace-nowrap">{formatCnpj(o.cnpj)}</Td>
                      <Td>
                        {label(ORGANIZATION_KINDS, o.kind)}
                        <p className="text-xs text-fg-muted">{label(POWERS, o.power)}</p>
                      </Td>
                      <Td className="text-right tabular-nums">{o.unitCount}</Td>
                      <Td>
                        <div className="flex flex-wrap gap-1">
                          {o.isPrimary ? <Badge tone="info">Principal</Badge> : null}
                          <Badge tone={REGISTRY_TONE[o.status] ?? 'neutral'}>
                            {label(REGISTRY_STATUS, o.status)}
                          </Badge>
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
