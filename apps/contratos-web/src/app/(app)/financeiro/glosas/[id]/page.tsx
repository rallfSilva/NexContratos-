import {
  GLOSA_ACTIONS,
  GLOSA_STATUSES,
  type GlosaAction,
  type GlosaDetail,
  type GlosaStatus,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader, Stat } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { FileItem } from '@/components/file-item';
import { FinanceDisclaimer, Warnings } from '@/components/finance-notes';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { GLOSA_STATUS_TONE, warningList } from '@/lib/finance-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { HistoryList } from '../../../fiscalizacao/history-list';
import { glosaStep } from '../actions';
import { GlosaStepDialog } from '../glosa-dialogs';

export const metadata = { title: 'Glosa · Financeiro · NexContratos' };

const OK: Record<string, string> = {
  proposta: 'Glosa proposta. Aguarda análise.',
  analisar: 'Análise iniciada.',
  efetivar: 'Glosa efetivada. O valor glosado deixa de ser liquidável.',
  indeferir: 'Glosa indeferida.',
  contestar: 'Contestação registrada.',
  manter: 'Glosa mantida após a contestação.',
  reverter: 'Glosa revertida.',
  cancelar: 'Proposta cancelada.',
};

/** Situações de origem de cada passo (a API confere de novo). */
const FROM: Record<GlosaAction, GlosaStatus[]> = {
  analisar: ['proposta'],
  efetivar: ['em_analise'],
  indeferir: ['em_analise'],
  contestar: ['efetivada'],
  manter: ['contestada'],
  reverter: ['efetivada', 'contestada', 'mantida'],
  cancelar: ['proposta', 'em_analise'],
};

const HELP: Record<GlosaAction, string> = {
  analisar: 'Registre o que será verificado na análise.',
  efetivar: 'Quem propôs a glosa não pode decidi-la. O valor deixa de ser liquidável.',
  indeferir: 'Quem propôs a glosa não pode decidi-la.',
  contestar: 'Registre a contestação apresentada pela contratada.',
  manter: 'Fundamente por que a contestação não procede.',
  reverter: 'O valor revertido volta a ser liquidável.',
  cancelar: 'A proposta deixa de valer.',
};

export default async function GlosaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<GlosaDetail>(`/v1/glosas/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const g = result.data;
  const decide = can(me, 'contracts:glosa:decide');
  const ownProposal = g.createdBy !== null && g.createdBy === (me.user.name ?? me.user.email);
  const steps = (Object.keys(FROM) as GlosaAction[]).filter(
    (a) =>
      FROM[a].includes(g.status) &&
      (decide || (a === 'cancelar' && ownProposal && can(me, 'contracts:glosa:propose'))),
  );
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro' },
          { label: 'Glosas', href: '/financeiro/glosas' },
          { label: `${g.number}/${g.year}` },
        ]}
      />
      <PageHeader
        title={`Glosa ${g.number}/${g.year}`}
        description={`Contrato ${g.contract.number} · ${g.contract.supplierName}`}
        action={
          steps.length ? (
            <div className="flex flex-wrap gap-2">
              {steps.map((a) => (
                <GlosaStepDialog
                  key={a}
                  action={glosaStep}
                  id={g.id}
                  step={a}
                  label={GLOSA_ACTIONS[a]}
                  description={HELP[a]}
                  primary={a === 'analisar' || a === 'efetivar'}
                />
              ))}
            </div>
          ) : null
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <Warnings items={warningList(sp.aviso)} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone={GLOSA_STATUS_TONE[g.status] ?? 'neutral'}>{GLOSA_STATUSES[g.status]}</Badge>
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Valor proposto" value={formatMoney(g.amount)} />
        <Stat label="Revertido" value={g.reversalAmount ? formatMoney(g.reversalAmount) : '—'} />
        <Stat
          label="Em vigor"
          value={formatMoney(g.effectiveAmount)}
          hint="O que reduz o valor a liquidar"
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="Motivo e decisões" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem label="Motivo" value={g.reason} />
              {g.legalBasis ? <DetailItem label="Fundamento" value={g.legalBasis} /> : null}
              {g.fileId ? <FileItem fileId={g.fileId} label="Arquivo" /> : null}
              {g.analysisNotes ? (
                <DetailItem
                  label="Análise"
                  value={`${g.analysisNotes} (${g.analyzedBy ?? '—'}, ${g.analyzedAt ? formatDateTime(g.analyzedAt) : '—'})`}
                />
              ) : null}
              {g.decisionNotes ? (
                <DetailItem
                  label="Decisão"
                  value={`${g.decisionNotes} (${g.decidedBy ?? '—'}, ${g.decidedAt ? formatDateTime(g.decidedAt) : '—'})`}
                />
              ) : null}
              {g.contestNotes ? (
                <DetailItem
                  label="Contestação da contratada"
                  value={`${g.contestNotes}${g.contestedAt ? ` (${formatDateTime(g.contestedAt)})` : ''}`}
                />
              ) : null}
              {g.reversalReason ? (
                <DetailItem
                  label="Reversão"
                  value={`${g.reversalReason} (${g.reversedBy ?? '—'}, ${g.reversedAt ? formatDateTime(g.reversedAt) : '—'})`}
                />
              ) : null}
              {g.statusReason ? <DetailItem label="Cancelamento" value={g.statusReason} /> : null}
            </dl>
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5 text-sm">
              {g.invoice ? (
                <DetailItem
                  label="Nota fiscal"
                  value={
                    <Link
                      href={`/financeiro/notas/${g.invoice.id}`}
                      className="text-primary hover:underline"
                    >
                      {g.invoice.number}
                      {g.invoice.series ? `/${g.invoice.series}` : ''}
                    </Link>
                  }
                />
              ) : null}
              {g.measurement ? (
                <DetailItem
                  label="Medição"
                  value={
                    <Link
                      href={`/fiscalizacao/medicoes/${g.measurement.id}`}
                      className="text-primary hover:underline"
                    >
                      {g.measurement.number}/{g.measurement.year}
                    </Link>
                  }
                />
              ) : null}
              {g.contractItem ? (
                <DetailItem label="Item" value={g.contractItem.description} />
              ) : null}
              <DetailItem
                label="Proposta por"
                value={`${g.createdBy ?? '—'} · ${formatDateTime(g.createdAt)}`}
              />
            </dl>
          </Card>
          <HistoryList entries={g.history} labels={GLOSA_STATUSES} createdLabel="Glosa proposta" />
        </div>
      </div>
      <FinanceDisclaimer text={g.disclaimer} />
    </>
  );
}
