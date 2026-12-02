import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { api } from '@/lib/api';
import { formatBytes } from '@/lib/format';

export const metadata = { title: 'Planos e módulos · Painel NexMind' };

interface Plan {
  code: string;
  name: string;
  description: string | null;
  maxUsers: number | null;
  maxStorageBytes: number | null;
  isActive: boolean;
  modules: string[];
  tenantCount: number;
}

export default async function PlansPage() {
  const { items } = await api<{ items: Plan[] }>('/v1/platform/plans');
  return (
    <>
      <PageHeader
        title="Planos e módulos"
        description="Planos de desenvolvimento (fictícios) até a definição dos planos comerciais."
      />
      <div className="grid gap-6 lg:grid-cols-3">
        {items.map((p) => (
          <Card key={p.code}>
            <CardHeader
              title={p.name}
              description={p.description ?? undefined}
              action={
                <Badge tone={p.isActive ? 'ok' : 'warn'}>{p.isActive ? 'Ativo' : 'Inativo'}</Badge>
              }
            />
            <dl className="grid grid-cols-3 gap-3 border-b border-slate-100 p-5 text-sm">
              <div>
                <dt className="text-slate-600">Clientes</dt>
                <dd className="tabular-nums font-medium">{p.tenantCount}</dd>
              </div>
              <div>
                <dt className="text-slate-600">Usuários</dt>
                <dd className="tabular-nums font-medium">{p.maxUsers ?? 'Ilimitado'}</dd>
              </div>
              <div>
                <dt className="text-slate-600">Armazenamento</dt>
                <dd className="font-medium">{formatBytes(p.maxStorageBytes)}</dd>
              </div>
            </dl>
            <ul className="space-y-1 p-5 text-sm">
              {p.modules.map((m) => (
                <li key={m} className="font-mono text-xs text-slate-700">
                  ✓ {m}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}
