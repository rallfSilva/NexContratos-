import type { AiConversationView } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { AssistantChat } from '@/components/assistant-chat';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { sendFeedback } from '../actions';

export const metadata = { title: 'Conversa · NexMind AI · NexContratos' };

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getMe();
  if (!can(me, 'contracts:ai:use') || !me.modules.includes('contracts.ai')) return <Denied />;
  const conv = await load(() => api<AiConversationView>(`/v1/ai/conversations/${id}`));
  if (conv.error) return <Problem error={conv.error} />;
  const c = conv.data;
  return (
    <>
      <Breadcrumb
        items={[{ label: 'NexMind AI', href: '/inteligencia/nexmind-ai' }, { label: c.title }]}
      />
      <PageHeader
        title={c.title}
        description={`${c.contextLabel ? `Contexto: ${c.contextLabel}. ` : ''}Esta conversa é apagada ${c.retentionDays === 0 ? 'ao fim do dia' : `${c.retentionDays} dias depois da última mensagem`}.`}
      />
      <Card>
        <div className="p-5">
          <AssistantChat conversationId={c.id} initial={c.messages} feedback={sendFeedback} />
        </div>
      </Card>
    </>
  );
}
