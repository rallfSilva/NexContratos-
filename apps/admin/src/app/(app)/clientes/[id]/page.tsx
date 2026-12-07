import { Badge, Card, CardHeader, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/flash';
import { ApiError, api } from '@/lib/api';
import { getPlatformUser } from '@/lib/platform';
import { type TenantLifecycle, TenantLifecycleCards } from './lifecycle';
import {
  formatBytes,
  formatDate,
  LIMIT_LABEL,
  SUBSCRIPTION_STATUS,
  TENANT_STATUS,
} from '@/lib/format';

interface TenantDetail extends Omit<TenantLifecycle, 'subscriptions'> {
  id: string;
  slug: string;
  name: string;
  status: string;
  timezone: string;
  subscriptions: {
    status: string;
    startsOn: string;
    endsOn: string | null;
    plan: { code: string; name: string };
    maxUsers: number | null;
    maxStorageBytes: number | null;
  }[];
  modules: {
    code: string;
    name: string;
    isPremium: boolean;
    source: string;
    enabled: boolean;
    validUntil: string | null;
  }[];
  limits: { code: string; value: number }[];
  usage: { counter: string; period: string; value: number }[];
}

const SOURCE: Record<string, string> = {
  plan: 'Plano',
  addon: 'Contratação avulsa',
  trial: 'Teste',
};

const FLASH: Record<string, string> = {
  criado: 'Cliente cadastrado. O administrador do órgão recebeu o convite.',
  atualizado: 'Dados atualizados.',
  situacao: 'Situação alterada.',
};

export default async function TenantDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const [{ id }, sp, user] = await Promise.all([params, searchParams, getPlatformUser()]);
  const t = await api<TenantDetail>(`/v1/platform/tenants/${id}`).catch((error: unknown) => {
    if (error instanceof ApiError && [404, 422].includes(error.problem.status)) notFound();
    throw error;
  });
  const status = TENANT_STATUS[t.status] ?? { label: t.status, tone: 'neutral' as const };
  const current = t.subscriptions[0];

  return (
    <>
      <PageHeader
        title={t.name}
        description={`${t.slug} · fuso ${t.timezone}`}
        action={
          <div className="flex items-center gap-3">
            <Badge tone={status.tone}>{status.label}</Badge>
            <Link
              href="/clientes"
              className="text-sm text-heading underline-offset-2 hover:underline"
            >
              ← Clientes
            </Link>
          </div>
        }
      />

      <Flash ok={sp.ok} erro={sp.erro} messages={FLASH} />
      <TenantLifecycleCards t={t} user={user} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Assinatura" />
          {current ? (
            <dl className="grid grid-cols-2 gap-4 p-5 text-sm">
              <div>
                <dt className="text-fg-muted">Plano</dt>
                <dd className="font-medium">{current.plan.name}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Situação</dt>
                <dd>
                  <Badge tone={SUBSCRIPTION_STATUS[current.status]?.tone ?? 'neutral'}>
                    {SUBSCRIPTION_STATUS[current.status]?.label ?? current.status}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt className="text-fg-muted">Início</dt>
                <dd>{formatDate(current.startsOn)}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Fim</dt>
                <dd>{current.endsOn ? formatDate(current.endsOn) : 'Sem data de término'}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Usuários no plano</dt>
                <dd className="tabular-nums">{current.maxUsers ?? 'Ilimitado'}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Armazenamento no plano</dt>
                <dd>{formatBytes(current.maxStorageBytes)}</dd>
              </div>
            </dl>
          ) : (
            <p className="p-5 text-sm text-fg-muted">Sem assinatura.</p>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Limites e uso"
            description="Limites próprios do cliente e o uso mais recente."
          />
          <div className="space-y-4 p-5 text-sm">
            <div>
              <p className="font-medium text-fg">Limites do cliente</p>
              {t.limits.length === 0 ? (
                <p className="text-fg-muted">Segue os limites do plano.</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {t.limits.map((l) => (
                    <li key={l.code} className="flex justify-between">
                      <span>{LIMIT_LABEL[l.code] ?? l.code}</span>
                      <span className="tabular-nums">{l.value.toLocaleString('pt-BR')}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="font-medium text-fg">Uso</p>
              {t.usage.length === 0 ? (
                <p className="text-fg-muted">Sem medições ainda.</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {t.usage.map((u) => (
                    <li key={u.counter} className="flex justify-between">
                      <span>{u.counter}</span>
                      <span className="tabular-nums">{u.value.toLocaleString('pt-BR')}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Módulos"
          description="O que o cliente pode usar hoje, e de onde vem cada módulo."
        />
        <Table>
          <caption className="sr-only">Módulos do cliente</caption>
          <thead>
            <tr>
              <Th>Módulo</Th>
              <Th>Origem</Th>
              <Th>Validade</Th>
              <Th>Situação</Th>
            </tr>
          </thead>
          <tbody>
            {t.modules.map((m) => (
              <tr key={m.code}>
                <Td>
                  <p className="font-medium">{m.name}</p>
                  <p className="font-mono text-xs text-fg-muted">
                    {m.code}
                    {m.isPremium ? ' · premium' : ''}
                  </p>
                </Td>
                <Td>{SOURCE[m.source] ?? m.source}</Td>
                <Td>{m.validUntil ? formatDate(m.validUntil) : 'Sem prazo'}</Td>
                <Td>
                  <Badge tone={m.enabled ? 'ok' : 'warn'}>
                    {m.enabled ? 'Ativo' : 'Desativado'}
                  </Badge>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
