import { Badge, Card, CardHeader, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/flash';
import { ApiError, api } from '@/lib/api';
import { getPlatformUser } from '@/lib/platform';
import { type TenantLifecycle, TenantLifecycleCards } from './lifecycle';
import { SubscriptionSection, type SubscriptionView } from './subscription';
import { formatBytes, formatCents, formatDate, TENANT_STATUS } from '@/lib/format';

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
  limitsStatus: {
    code: string;
    limit: number | null;
    used: number;
    percent: number | null;
    overridden: boolean;
  }[];
}

const LIMIT_NAME: Record<string, string> = {
  users: 'Usuários (ativos e convidados)',
  storage_bytes: 'Armazenamento',
  ai_monthly_cents: 'NexMind AI no mês',
};

const USAGE_COLUMNS: [string, string][] = [
  ['users_active', 'Usuários ativos'],
  ['users_logged_in', 'Entraram no mês'],
  ['contracts', 'Contratos'],
  ['files', 'Arquivos'],
  ['storage_bytes', 'Armazenamento'],
  ['ai_requests', 'Pedidos à IA'],
  ['ai_cost_cents', 'Custo da IA'],
];

function amount(code: string, n: number): string {
  if (code === 'storage_bytes') return formatBytes(n);
  if (code === 'ai_monthly_cents') return formatCents(n);
  return n.toLocaleString('pt-BR');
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
  contratacao: 'Contratação registrada.',
  aditivo: 'Termo aditivo registrado.',
  plano: 'Plano trocado.',
  termos: 'Termos do plano aplicados.',
  assinatura: 'Situação da assinatura alterada.',
  nota: 'Nota fiscal registrada.',
  pagamento: 'Pagamento registrado.',
  adicional: 'Módulo adicional salvo.',
  limite: 'Limite salvo.',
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
  const [subscription, plans, usage] = await Promise.all([
    api<SubscriptionView>(`/v1/platform/tenants/${id}/subscription`),
    api<{
      items: { code: string; name: string; isActive: boolean }[];
      modules: { code: string; name: string }[];
    }>('/v1/platform/plans'),
    api<{ months: { period: string; counters: Record<string, number> }[] }>(
      `/v1/platform/tenants/${id}/usage`,
    ),
  ]);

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

      <SubscriptionSection
        tenantId={t.id}
        view={subscription}
        plans={plans.items}
        modules={plans.modules}
        user={user}
      />

      <Card className="mb-6">
        <CardHeader
          title="Limites contratados e uso atual"
          description="Ao atingir 100%, o órgão não cria novos usuários nem envia novos arquivos. Nada é apagado."
        />
        <ul className="space-y-2 p-5 text-sm">
          {t.limitsStatus.map((l) => (
            <li key={l.code} className="flex items-center justify-between gap-2">
              <span>
                {LIMIT_NAME[l.code] ?? l.code}
                {l.overridden ? ' (exceção do cliente)' : ''}
              </span>
              <span className="flex items-center gap-2 tabular-nums">
                {amount(l.code, l.used)}
                {l.limit === null ? ' · sem limite' : ` de ${amount(l.code, l.limit)}`}
                {l.percent !== null && l.percent >= 80 ? (
                  <Badge tone={l.percent >= 100 ? 'critical' : 'warn'}>{l.percent}%</Badge>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader
          title="Consumo mês a mês"
          description="Medido pela rotina diária do worker. Só números, sem conteúdo do órgão."
        />
        {usage.months.length === 0 ? (
          <p className="p-5 text-sm text-fg-muted">Sem dados ainda.</p>
        ) : (
          <Table>
            <caption className="sr-only">Consumo mensal</caption>
            <thead>
              <tr>
                <Th>Mês</Th>
                {USAGE_COLUMNS.map(([, label]) => (
                  <Th key={label}>{label}</Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {usage.months.map((m) => (
                <tr key={m.period}>
                  <Td>
                    {m.period.slice(5, 7)}/{m.period.slice(0, 4)}
                  </Td>
                  {USAGE_COLUMNS.map(([code]) => (
                    <Td key={code} className="tabular-nums">
                      {m.counters[code] === undefined
                        ? '—'
                        : amount(
                            code === 'ai_cost_cents' ? 'ai_monthly_cents' : code,
                            m.counters[code],
                          )}
                    </Td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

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
