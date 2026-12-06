import {
  AI_DRAFT_KIND_LABELS,
  type AiDraftSummary,
  type AiStatus,
  type ContractList,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { Input, Select, Textarea } from '@nexmind/ui/next';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { FormField } from '@/components/form-bits';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createDraft } from '../actions';

export const metadata = { title: 'Minutas com IA · NexContratos' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Minutas assistidas (fase 12, entrega 6): pedir, abrir e revisar as minutas da pessoa. */
export default async function DraftsPage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string; tipo?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:ai:draft') || !me.modules.includes('contracts.ai')) return <Denied />;
  const [status, list, contracts] = await Promise.all([
    load(() => api<AiStatus>('/v1/ai/status')),
    load(() => api<AiDraftSummary[]>('/v1/ai/drafts')),
    load(() => api<ContractList>('/v1/contracts?limit=200&ordem=numero')),
  ]);
  if (list.error) return <Problem error={list.error} />;
  const feature = status.data?.features.find((f) => f.feature === 'minutas');
  const ready = !status.data?.blockedReason && feature?.enabled;
  const preselected = sp.contrato && UUID.test(sp.contrato) ? sp.contrato : '';
  const kind = sp.tipo && sp.tipo in AI_DRAFT_KIND_LABELS ? sp.tipo : 'comunicacao_contratada';
  return (
    <>
      <PageHeader
        title="Minutas com IA"
        description="A IA redige a partir dos registros do sistema que você pode ver e cita cada um. Você revisa, edita e exporta em PDF com a marca MINUTA. Nada é enviado, assinado ou publicado pelo sistema."
      />
      {ready ? (
        <Card className="mb-4">
          <CardHeader
            title="Nova minuta"
            description="Comunicação, pedido de esclarecimento e resumo de alterações são sobre um contrato; o relatório de acompanhamento aceita até 5."
          />
          <ActionForm action={createDraft} submitLabel="Redigir minuta" className="space-y-4 p-5">
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label="Tipo de minuta" name="draft-kind" required>
                <Select id="draft-kind" name="kind" defaultValue={kind}>
                  {Object.entries(AI_DRAFT_KIND_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField
                label="Contratos"
                name="draft-contracts"
                required
                hint="Segure Ctrl (ou Cmd) para escolher mais de um no relatório de acompanhamento."
              >
                <Select
                  id="draft-contracts"
                  name="contractIds"
                  multiple
                  size={5}
                  defaultValue={preselected ? [preselected] : []}
                >
                  {(contracts.data?.items ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.number} · {c.supplier.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Início do período" name="draft-start" hint="Opcional.">
                <Input id="draft-start" name="periodStart" type="date" />
              </FormField>
              <FormField label="Fim do período" name="draft-end" hint="Opcional.">
                <Input id="draft-end" name="periodEnd" type="date" />
              </FormField>
            </div>
            <FormField label="Título" name="draft-title" hint="Opcional; o sistema sugere um.">
              <Input id="draft-title" name="title" maxLength={200} />
            </FormField>
            <FormField
              label="Orientação para a redação"
              name="draft-guidance"
              hint="Opcional. Ex.: tom, pontos a destacar, prazo pedido. Não inclua dados pessoais."
            >
              <Textarea id="draft-guidance" name="guidance" rows={3} maxLength={2000} />
            </FormField>
          </ActionForm>
        </Card>
      ) : (
        <Card className="mb-4">
          <p className="p-5 text-sm text-fg-muted">
            {status.data?.blockedMessage ??
              'As minutas com IA não estão ligadas no órgão. A administração liga em Configurações do NexMind AI.'}
          </p>
        </Card>
      )}
      <Card>
        <CardHeader title="Suas minutas" description="Só você vê as suas minutas." />
        {list.data.length === 0 ? (
          <EmptyState title="Nenhuma minuta ainda" />
        ) : (
          <ul className="divide-y divide-line text-sm">
            {list.data.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                <div>
                  <Link
                    href={`/inteligencia/nexmind-ai/minutas/${d.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {d.title}
                  </Link>
                  <p className="text-xs text-fg-muted">
                    {AI_DRAFT_KIND_LABELS[d.kind]} · {d.contracts.map((c) => c.number).join(', ')} ·
                    atualizada em {formatDateTime(d.updatedAt)}
                  </p>
                </div>
                <Badge tone={d.edited ? 'ok' : 'info'}>
                  {d.edited ? `Revisada (versão ${d.version})` : 'Texto da IA, sem revisão'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
