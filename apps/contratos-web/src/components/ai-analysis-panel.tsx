import {
  AI_ANALYSIS_KIND_LABELS,
  type AiAnalysisKind,
  type AiAnalysisView,
} from '@nexmind/contracts';
import { buttonClass, Card, CardHeader } from '@nexmind/ui';
import Link from 'next/link';
import { runAnalysis } from '@/app/(app)/inteligencia/nexmind-ai/actions';
import { ActionForm } from '@/components/action-form';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, type Me } from '@/lib/me';

/**
 * Análises do NexMind AI na tela do contrato ou do documento: pedir resumo, cláusulas,
 * comparação de versões e sugestão de campos, e abrir as últimas feitas.
 */
export async function AiAnalysisPanel({
  me,
  entityType,
  entityId,
  canCompare = false,
}: {
  me: Me;
  entityType: 'contrato' | 'documento';
  entityId: string;
  /** Documento com versão anterior (comparação). */
  canCompare?: boolean;
}) {
  if (!me.modules.includes('contracts.ai')) return null;
  const analyze = can(me, 'contracts:ai:analyze');
  const draft = entityType === 'contrato' && can(me, 'contracts:ai:draft');
  if (!analyze && !draft) return null;
  const list = await load(() =>
    api<AiAnalysisView[]>(`/v1/ai/analyses?entityType=${entityType}&entityId=${entityId}`),
  );
  const kinds: AiAnalysisKind[] =
    entityType === 'contrato'
      ? [
          'resumo',
          'clausulas',
          ...(me.modules.includes('contracts.risks') ? (['pontos_atencao'] as const) : []),
        ]
      : ['resumo', 'clausulas', ...(canCompare ? (['comparacao'] as const) : []), 'extracao'];
  const labels: Record<AiAnalysisKind, string> = {
    resumo: 'Resumir',
    clausulas: 'Cláusulas por tema',
    comparacao: 'Comparar com a versão anterior',
    extracao: 'Sugerir campos',
    pontos_atencao: 'Sugerir pontos de atenção',
  };
  const done = list.error || !analyze ? [] : list.data;
  return (
    <Card>
      <CardHeader
        title="Análises do NexMind AI"
        description="A IA lê o texto do documento e cita os trechos. Confira antes de usar: nada é aplicado ao cadastro sem confirmação."
      />
      <div className="flex flex-wrap gap-2 p-5">
        {(analyze ? kinds : []).map((k) => (
          <ActionForm
            key={k}
            action={runAnalysis}
            hidden={{ kind: k, entityType, entityId }}
            submitLabel={labels[k]}
            variant="secondary"
          />
        ))}
        {draft ? (
          <Link
            href={`/inteligencia/nexmind-ai/minutas?contrato=${entityId}`}
            className={buttonClass('secondary')}
          >
            Redigir minuta com IA
          </Link>
        ) : null}
      </div>
      {done.length ? (
        <ul className="divide-y divide-line border-t border-line text-sm">
          {done.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
              <Link
                href={`/inteligencia/nexmind-ai/analises/${a.id}`}
                className="font-medium text-primary hover:underline"
              >
                {AI_ANALYSIS_KIND_LABELS[a.kind]}
                {a.status === 'falha' ? ' (falhou)' : ''}
              </Link>
              <span className="text-fg-muted">
                {a.requestedBy} · {formatDateTime(a.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
