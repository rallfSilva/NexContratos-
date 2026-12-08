import { PORTAL_ACCOUNT_STATUS_LABELS, type PortalAccount } from '@nexmind/contracts';
import { Badge, buttonClass, Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ACCOUNT_TONE } from '@/lib/portal-ui';

export const metadata = { title: 'Portal da contratada · NexContratos' };

const FILTERS: { key: string; label: string }[] = [
  { key: '', label: 'Todas' },
  { key: 'active', label: 'Ativas' },
  { key: 'invited', label: 'Convidadas' },
  { key: 'suspended', label: 'Suspensas' },
  { key: 'revoked', label: 'Revogadas' },
];

/** Contas externas do órgão, por fornecedor, com situação e último acesso. */
export default async function ExternalAccessPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string }>;
}) {
  const { situacao } = await searchParams;
  const me = await getMe();
  const filter = FILTERS.some((f) => f.key === situacao) ? (situacao ?? '') : '';
  const result = await load(() =>
    api<{ items: PortalAccount[] }>(
      `/v1/portal-accounts?limit=200${filter ? `&situacao=${filter}` : ''}`,
    ),
  );
  if (result.error) return <Problem error={result.error} />;
  const bySupplier = new Map<string, { name: string; items: PortalAccount[] }>();
  for (const a of result.data.items) {
    const g = bySupplier.get(a.supplierId) ?? { name: a.supplierName, items: [] };
    g.items.push(a);
    bySupplier.set(a.supplierId, g);
  }

  return (
    <>
      <PageHeader
        title="Portal da contratada"
        description="Representantes das contratadas com conta no portal. O acesso a cada contrato é concedido na aba “Portal da contratada” do contrato."
        action={
          can(me, 'contracts:portal:read') ? (
            <Link href="/acessos-externos/configuracao" className={buttonClass('secondary')}>
              Configuração do portal
            </Link>
          ) : null
        }
      />
      <nav aria-label="Filtrar por situação" className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={f.key ? `/acessos-externos?situacao=${f.key}` : '/acessos-externos'}
            aria-current={f.key === filter ? 'page' : undefined}
            className={buttonClass(f.key === filter ? 'primary' : 'ghost', 'h-8 text-xs')}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {bySupplier.size === 0 ? (
        <Card>
          <EmptyState
            title="Nenhuma conta externa"
            description="Convide um representante pela aba “Portal da contratada” de um contrato."
          />
        </Card>
      ) : (
        <div className="space-y-6">
          {[...bySupplier.entries()].map(([supplierId, g]) => (
            <Card key={supplierId}>
              <h2 className="border-b border-line px-5 py-3 text-base font-semibold text-heading">
                {g.name}
              </h2>
              <div className="overflow-x-auto">
                <Table>
                  <thead>
                    <tr>
                      <Th>Pessoa</Th>
                      <Th>Situação</Th>
                      <Th>Contratos com acesso</Th>
                      <Th>Último acesso</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.items.map((a) => (
                      <tr key={a.id}>
                        <Td>
                          <Link
                            href={`/acessos-externos/${a.id}`}
                            className="font-medium underline"
                          >
                            {a.fullName}
                          </Link>
                          <span className="block text-xs text-fg-muted">{a.email}</span>
                        </Td>
                        <Td>
                          <Badge tone={ACCOUNT_TONE[a.status]}>
                            {PORTAL_ACCOUNT_STATUS_LABELS[a.status]}
                          </Badge>
                        </Td>
                        <Td>{a.activeGrants}</Td>
                        <Td className="whitespace-nowrap">
                          {a.lastAccessAt ? formatDateTime(a.lastAccessAt) : 'Nunca entrou'}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
