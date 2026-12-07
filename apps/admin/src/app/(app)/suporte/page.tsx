import { Badge, Button, Card, CardHeader, EmptyState, Field, PageHeader } from '@nexmind/ui';
import { Select, Textarea } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { api } from '@/lib/api';
import { formatDateTime, SUPPORT_STATUS } from '@/lib/format';
import { requestSupportAccess, revokeSupportAccess } from './actions';

export const metadata = { title: 'Acesso de suporte · Painel NexMind' };

interface Grant {
  id: string;
  tenant: { id: string; name: string; slug: string };
  requester: string;
  status: string;
  reason: string;
  durationMinutes: number;
  decidedAt: string | null;
  decisionNote: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  requestedAt: string;
}

const FLASH: Record<string, string> = {
  pedido: 'Pedido enviado. Os administradores do órgão foram avisados e precisam aprovar.',
  encerrado: 'Acesso encerrado.',
};

const DURATIONS = [15, 30, 60, 120, 240];

/**
 * Acesso excepcional de suporte: a NexMind pede, o administrador do órgão aprova. Aprovado, o
 * acesso é só leitura, pelo NexContratos, pelo tempo pedido, e cada acesso fica registrado.
 */
export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const [sp, grants, tenants] = await Promise.all([
    searchParams,
    api<{ items: Grant[] }>('/v1/platform/support-access'),
    api<{ items: { id: string; name: string; status: string }[] }>('/v1/platform/tenants'),
  ]);
  return (
    <>
      <PageHeader
        title="Acesso de suporte"
        description="Leitura temporária dos dados de um órgão, só com aprovação do administrador do órgão."
      />
      <Flash ok={sp.ok} erro={sp.erro} messages={FLASH} />
      <div className="space-y-6">
        <Card>
          <CardHeader title="Pedidos e acessos" />
          {grants.items.length === 0 ? (
            <EmptyState title="Nenhum pedido de acesso." />
          ) : (
            <ul className="divide-y divide-line" aria-label="Pedidos de acesso de suporte">
              {grants.items.map((g) => {
                const s = SUPPORT_STATUS[g.status] ?? { label: g.status, tone: 'neutral' as const };
                return (
                  <li key={g.id} className="space-y-2 p-5 text-sm" data-testid="support-grant">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium">{g.tenant.name}</p>
                      <Badge tone={s.tone}>{s.label}</Badge>
                    </div>
                    <p className="text-fg-muted">
                      {g.requester} · pedido em {formatDateTime(g.requestedAt)} ·{' '}
                      {g.durationMinutes} min
                      {g.status === 'approved' && g.expiresAt
                        ? ` · vale até ${formatDateTime(g.expiresAt)}`
                        : ''}
                    </p>
                    <p>{g.reason}</p>
                    {g.decisionNote ? (
                      <p className="text-fg-muted">Resposta do órgão: {g.decisionNote}</p>
                    ) : null}
                    {g.status === 'pending' || g.status === 'approved' ? (
                      <form action={revokeSupportAccess}>
                        <input type="hidden" name="id" value={g.id} />
                        <Button type="submit" variant="secondary">
                          {g.status === 'pending' ? 'Cancelar pedido' : 'Encerrar acesso'}
                        </Button>
                      </form>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Pedir acesso"
            description="O pedido vale 24 horas. A janela de acesso começa quando o órgão aprova."
          />
          <form action={requestSupportAccess} className="grid gap-4 p-5 text-sm md:grid-cols-2">
            <Field label="Órgão" htmlFor="tenantId">
              <Select id="tenantId" name="tenantId" required>
                {tenants.items
                  .filter((t) => t.status !== 'terminated')
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Duração" htmlFor="durationMinutes">
              <Select id="durationMinutes" name="durationMinutes" defaultValue="60">
                {DURATIONS.map((d) => (
                  <option key={d} value={d}>
                    {d < 60 ? `${d} minutos` : `${d / 60} hora${d > 60 ? 's' : ''}`}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="md:col-span-2">
              <Field label="Motivo (o órgão verá este texto)" htmlFor="reason">
                <Textarea
                  id="reason"
                  name="reason"
                  rows={3}
                  required
                  minLength={10}
                  maxLength={1000}
                />
              </Field>
            </div>
            <div className="md:col-span-2">
              <Button type="submit">Pedir acesso</Button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
