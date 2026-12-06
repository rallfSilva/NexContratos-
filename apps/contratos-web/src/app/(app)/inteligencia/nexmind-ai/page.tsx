import { AI_CONTEXT_LABELS, type AiConversationSummary, type AiStatus } from '@nexmind/contracts';
import { Button, Card, CardHeader, EmptyState, PageHeader, buttonClass } from '@nexmind/ui';
import Link from 'next/link';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { deleteConversation, startConversation } from './actions';

export const metadata = { title: 'NexMind AI · NexContratos' };

/** Assistente do NexMind AI: conversas da pessoa (fase 12, entrega 3). */
export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:ai:use') || !me.modules.includes('contracts.ai')) return <Denied />;
  const [status, list] = await Promise.all([
    load(() => api<AiStatus>('/v1/ai/status')),
    load(() => api<{ items: AiConversationSummary[] }>('/v1/ai/conversations')),
  ]);
  if (list.error) return <Problem error={list.error} />;
  const assistant = status.data?.features.find((f) => f.feature === 'assistente');
  const ready = !status.data?.blockedReason && assistant?.enabled;
  return (
    <>
      <PageHeader
        title="NexMind AI"
        description="Pergunte sobre contratos, atas, fornecedores, fiscalização, financeiro e documentos. A IA consulta só o que você pode ver, cita as fontes e não altera nada."
        action={
          ready ? (
            <form action={startConversation}>
              <Button type="submit">Nova conversa</Button>
            </form>
          ) : null
        }
      />
      <Flash message={sp.ok === 'apagada' ? 'Conversa apagada.' : null} />
      {sp.erro ? (
        <p role="alert" className="mb-4 text-sm text-critical-fg">
          {sp.erro}
        </p>
      ) : null}
      {!ready ? (
        <Card className="mb-4">
          <p className="p-5 text-sm text-fg-muted">
            {status.data?.blockedMessage ??
              'O assistente não está ligado no órgão. A administração liga em Configurações do NexMind AI.'}
          </p>
        </Card>
      ) : null}
      <Card>
        <CardHeader title="Suas conversas" description="Só você vê as suas conversas." />
        {list.data.items.length === 0 ? (
          <EmptyState title="Nenhuma conversa ainda" />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.items.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                <div>
                  <Link
                    href={`/inteligencia/nexmind-ai/${c.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {c.title}
                  </Link>
                  <p className="text-xs text-fg-muted">
                    {c.contextType ? `${AI_CONTEXT_LABELS[c.contextType]} · ` : ''}
                    última mensagem em {formatDateTime(c.lastMessageAt)}
                  </p>
                </div>
                <form action={deleteConversation}>
                  <input type="hidden" name="id" value={c.id} />
                  <button type="submit" className={buttonClass('ghost')}>
                    Apagar
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
