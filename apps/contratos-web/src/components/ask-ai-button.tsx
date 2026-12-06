import { buttonClass } from '@nexmind/ui';
import { startConversation } from '@/app/(app)/inteligencia/nexmind-ai/actions';
import { can, type Me } from '@/lib/me';

/** "Perguntar ao NexMind AI" sobre o registro da tela (abre conversa com esse contexto). */
export function AskAiButton({
  me,
  contextType,
  contextId,
}: {
  me: Me;
  contextType: 'contrato' | 'ata' | 'fornecedor' | 'documento';
  contextId: string;
}) {
  if (!can(me, 'contracts:ai:use') || !me.modules.includes('contracts.ai')) return null;
  return (
    <form action={startConversation}>
      <input type="hidden" name="contextType" value={contextType} />
      <input type="hidden" name="contextId" value={contextId} />
      <button type="submit" className={buttonClass('secondary')}>
        Perguntar ao NexMind AI
      </button>
    </form>
  );
}
