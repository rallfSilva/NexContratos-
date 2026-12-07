import { Badge, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { decideSupportAccess } from './actions';

export const metadata = { title: 'Acessos de suporte · NexContratos' };

interface Grant {
  id: string;
  status: string;
  requester: string;
  reason: string;
  durationMinutes: number;
  expiresAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  requestedAt: string;
  accesses: number;
}

const STATUS: Record<string, { label: string; tone: 'ok' | 'info' | 'critical' | 'neutral' }> = {
  pending: { label: 'Aguardando sua decisão', tone: 'info' },
  approved: { label: 'Aprovado, em vigor', tone: 'ok' },
  denied: { label: 'Recusado', tone: 'critical' },
  revoked: { label: 'Encerrado', tone: 'neutral' },
  expired: { label: 'Expirado', tone: 'neutral' },
};

const FLASH: Record<string, string> = {
  aprovado: 'Acesso aprovado. Ele é só de leitura e termina sozinho no prazo.',
  recusado: 'Pedido recusado.',
  revogado: 'Acesso revogado. O suporte perdeu o acesso imediatamente.',
};

const minutes = (n: number) => (n < 60 ? `${n} minutos` : `${n / 60} hora${n > 60 ? 's' : ''}`);

/**
 * Pedidos de acesso da equipe de suporte da NexMind. Só quem administra o órgão decide; o acesso
 * aprovado é só leitura, dura o tempo pedido e cada entrada fica nos logs de acesso.
 */
export default async function SupportAccessPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ ok }, result] = await Promise.all([
    searchParams,
    load(() => api<{ items: Grant[] }>('/v1/support-access')),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const items = result.data.items;
  return (
    <>
      <PageHeader
        title="Acessos de suporte"
        description="A equipe da NexMind só vê os dados do órgão com a sua aprovação, só para leitura e pelo tempo pedido."
      />
      <Flash message={ok ? (FLASH[ok] ?? null) : null} />
      <Card>
        <CardHeader title="Pedidos" />
        {items.length === 0 ? (
          <EmptyState title="Nenhum pedido de acesso da NexMind." />
        ) : (
          <ul className="divide-y divide-line" aria-label="Pedidos de acesso de suporte">
            {items.map((g) => {
              const s = STATUS[g.status] ?? { label: g.status, tone: 'neutral' as const };
              return (
                <li key={g.id} className="space-y-2 p-5 text-sm" data-testid="support-grant">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">{g.requester} (suporte NexMind)</p>
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </div>
                  <p>{g.reason}</p>
                  <p className="text-fg-muted">
                    Pedido em {formatDateTime(g.requestedAt)} · duração {minutes(g.durationMinutes)}
                    {g.expiresAt && g.status === 'approved'
                      ? ` · vale até ${formatDateTime(g.expiresAt)}`
                      : ''}
                    {g.decidedBy ? ` · decidido por ${g.decidedBy}` : ''}
                    {g.decidedAt ? ` · ${g.accesses} acesso(s) registrado(s)` : ''}
                  </p>
                  {g.decisionNote ? (
                    <p className="text-fg-muted">Resposta: {g.decisionNote}</p>
                  ) : null}
                  {g.status === 'pending' ? (
                    <div className="flex flex-wrap gap-2">
                      <ReasonAction
                        action={decideSupportAccess}
                        fields={{ id: g.id, action: 'approve' }}
                        label="Aprovar"
                        title="Aprovar acesso de suporte"
                        description={`${g.requester} poderá consultar os dados do órgão, sem alterar nada, por ${minutes(g.durationMinutes)} a partir de agora.`}
                        confirmLabel="Aprovar"
                        variant="primary"
                        needsReason={false}
                      />
                      <ReasonAction
                        action={decideSupportAccess}
                        fields={{ id: g.id, action: 'deny' }}
                        label="Recusar"
                        title="Recusar acesso de suporte"
                        description="O motivo é enviado à NexMind."
                        confirmLabel="Recusar"
                        variant="danger"
                      />
                    </div>
                  ) : g.status === 'approved' ? (
                    <ReasonAction
                      action={decideSupportAccess}
                      fields={{ id: g.id, action: 'revoke' }}
                      label="Revogar agora"
                      title="Revogar acesso de suporte"
                      description="O suporte perde o acesso imediatamente."
                      confirmLabel="Revogar"
                      variant="danger"
                      needsReason={false}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
