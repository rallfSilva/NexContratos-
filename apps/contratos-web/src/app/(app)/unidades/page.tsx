import { Badge, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatCnpj, ORG_KIND } from '@/lib/format';
import { load } from '@/lib/load';

export const metadata = { title: 'Entidades e unidades · NexContratos' };

interface Unit {
  id: string;
  name: string;
  acronym: string | null;
  parentId: string | null;
  isManagingUnit: boolean;
}
interface Org {
  id: string;
  name: string;
  legalName: string;
  cnpj: string;
  kind: string;
  isPrimary: boolean;
  units: Unit[];
}

function UnitTree({
  units,
  parentId = null,
  depth = 0,
}: {
  units: Unit[];
  parentId?: string | null;
  depth?: number;
}) {
  const children = units.filter((u) => u.parentId === parentId);
  if (children.length === 0) return null;
  return (
    <ul className={depth === 0 ? 'space-y-1' : 'mt-1 ml-5 space-y-1 border-l border-line pl-4'}>
      {children.map((u) => (
        <li key={u.id}>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium text-fg">{u.name}</span>
            {u.acronym ? <span className="text-fg-muted">({u.acronym})</span> : null}
            {u.isManagingUnit ? <Badge tone="info">Unidade gestora</Badge> : null}
          </div>
          <UnitTree units={units} parentId={u.id} depth={depth + 1} />
        </li>
      ))}
    </ul>
  );
}

export default async function UnitsPage() {
  const result = await load(async () => {
    const [orgs, units] = await Promise.all([
      api<{ items: Omit<Org, 'units'>[] }>('/v1/organizations'),
      api<{ items: (Unit & { organizationId: string })[] }>('/v1/org-units?status=active'),
    ]);
    return {
      items: orgs.items.map((o) => ({
        ...o,
        units: units.items.filter((u) => u.organizationId === o.id),
      })),
    };
  });
  if (result.error) return <Problem error={result.error} />;

  return (
    <>
      <PageHeader
        title="Entidades e unidades"
        description="Cada CNPJ do órgão é uma entidade contratante, com as suas próprias unidades. Contratos, empenhos e o PNCP usam a entidade."
      />
      {result.data.items.length === 0 ? (
        <Card>
          <EmptyState title="Nenhuma entidade cadastrada" />
        </Card>
      ) : (
        <div className="space-y-5">
          {result.data.items.map((org) => (
            <Card key={org.id}>
              <CardHeader
                title={org.name}
                description={`${org.legalName} · CNPJ ${formatCnpj(org.cnpj)}`}
                action={
                  <div className="flex gap-2">
                    {org.isPrimary ? <Badge tone="ok">Principal</Badge> : null}
                    <Badge tone="neutral">{ORG_KIND[org.kind] ?? org.kind}</Badge>
                  </div>
                }
              />
              <div className="p-5">
                {org.units.length === 0 ? (
                  <p className="text-sm text-fg-muted">Sem unidades cadastradas.</p>
                ) : (
                  <UnitTree units={org.units} />
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
