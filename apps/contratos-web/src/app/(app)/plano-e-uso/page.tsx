import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';

export const metadata = { title: 'Plano e uso · NexContratos' };

interface PlanUsage {
  readOnly: boolean;
  subscription: {
    status: string;
    planName: string;
    startsOn: string;
    endsOn: string | null;
    contractNumber: string | null;
  } | null;
  modules: { code: string; name: string; source: string; validUntil: string | null }[];
  limits: { code: string; limit: number | null; used: number; percent: number | null }[];
}

const STATUS: Record<string, string> = {
  trial: 'Em avaliação',
  active: 'Ativa',
  irregular: 'Em regularização',
  suspended: 'Suspensa',
};

const LIMIT: Record<string, string> = {
  users: 'Usuários (ativos e convidados)',
  storage_bytes: 'Armazenamento de arquivos',
  ai_monthly_cents: 'NexMind AI no mês',
};

const SOURCE: Record<string, string> = {
  plan: 'Plano',
  addon: 'Adicional',
  trial: 'Avaliação',
};

const date = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' }).format(new Date(iso));

function amount(code: string, n: number): string {
  if (code === 'storage_bytes') {
    const gb = n / 1024 ** 3;
    return gb >= 1
      ? `${gb.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`
      : `${Math.round(n / 1024 ** 2).toLocaleString('pt-BR')} MB`;
  }
  if (code === 'ai_monthly_cents') {
    return (n / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  return n.toLocaleString('pt-BR');
}

export default async function PlanUsagePage() {
  const result = await load(() => api<PlanUsage>('/v1/plan-usage'));
  if (result.error) return <Problem error={result.error} />;
  const d = result.data;
  return (
    <>
      <PageHeader
        title="Plano e uso"
        description="O que o órgão contratou com a NexMind e quanto está usando. Para ampliar, fale com a NexMind."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Contratação" />
          {d.subscription ? (
            <dl className="grid grid-cols-2 gap-4 p-5 text-sm">
              <div>
                <dt className="text-fg-muted">Plano</dt>
                <dd className="font-medium">{d.subscription.planName}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Situação</dt>
                <dd>{STATUS[d.subscription.status] ?? d.subscription.status}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Vigência</dt>
                <dd>
                  {date(d.subscription.startsOn)} a{' '}
                  {d.subscription.endsOn ? date(d.subscription.endsOn) : 'sem término'}
                </dd>
              </div>
              <div>
                <dt className="text-fg-muted">Contrato</dt>
                <dd>{d.subscription.contractNumber ?? '—'}</dd>
              </div>
            </dl>
          ) : (
            <p className="p-5 text-sm text-fg-muted">Sem contratação registrada.</p>
          )}
          {d.readOnly ? (
            <p className="px-5 pb-5 text-sm text-warn-fg">
              O acesso está suspenso: é possível consultar tudo, mas não gravar.
            </p>
          ) : null}
        </Card>

        <Card>
          <CardHeader
            title="Limites e uso"
            description="Ao atingir um limite, só o que é novo é recusado. Nada é apagado."
          />
          <ul className="space-y-4 p-5 text-sm">
            {d.limits.map((l) => {
              const pct = l.percent === null ? null : Math.min(l.percent, 100);
              return (
                <li key={l.code}>
                  <div className="flex justify-between gap-2">
                    <span>{LIMIT[l.code] ?? l.code}</span>
                    <span className="tabular-nums">
                      {amount(l.code, l.used)}
                      {l.limit === null ? ' · sem limite' : ` de ${amount(l.code, l.limit)}`}
                    </span>
                  </div>
                  {pct !== null ? (
                    <div
                      className="mt-1 h-2 rounded bg-surface-muted"
                      role="meter"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                      aria-label={LIMIT[l.code] ?? l.code}
                    >
                      <div
                        className={`h-2 rounded ${(l.percent ?? 0) >= 100 ? 'bg-critical-fg' : (l.percent ?? 0) >= 80 ? 'bg-warn-fg' : 'bg-ok-fg'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Módulos contratados" />
        <ul className="grid gap-2 p-5 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {d.modules.map((m) => (
            <li key={m.code} className="flex items-center gap-2">
              <Badge tone={m.source === 'plan' ? 'ok' : 'info'}>
                {SOURCE[m.source] ?? m.source}
              </Badge>
              {m.name}
              {m.validUntil ? (
                <span className="text-xs text-fg-muted">até {date(m.validUntil)}</span>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
