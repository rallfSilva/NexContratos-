import {
  COST_LINE_KINDS,
  COST_SHEET_VERSION_KINDS,
  COST_SHEET_VERSION_STATUSES,
  type CostSheetVersionDetail,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Stat, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatPct, money } from '@/lib/changes-ui';
import { formatDay, formatQuantity } from '@/lib/contracts-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { closeCostVersion, saveCostVersion } from '../../actions';
import { CostLinesEditor } from '../../sheet-dialogs';

export const metadata = { title: 'Versão da planilha de custos · NexContratos' };

const OK: Record<string, string> = {
  versao: 'Versão criada em rascunho.',
  salva: 'Rubricas salvas.',
  fechada: 'Versão fechada. As rubricas não mudam mais.',
};

const br = (v: string | null) => (v ?? '').replace('.', ',');

export default async function CostVersionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<CostSheetVersionDetail>(`/v1/cost-sheet-versions/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const v = result.data;
  const manage =
    can(me, 'contracts:price_adjustment:manage') || can(me, 'contracts:rebalancing:manage');
  const draft = v.status === 'rascunho';
  const modules = [...new Set(v.lines.map((l) => l.module))];
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Contratos', href: '/contratos' },
          { label: 'Planilhas de custo', href: `/contratos/${v.contractId}/planilhas` },
          { label: `${v.category} v${v.version}` },
        ]}
      />
      <PageHeader
        title={`${v.category}: versão ${v.version}`}
        description={`${COST_SHEET_VERSION_KINDS[v.kind]} · referência ${formatDay(v.referenceDate)} · ${formatQuantity(v.positions)} posto(s)`}
        action={
          draft && manage ? (
            <ReasonAction
              action={closeCostVersion}
              fields={{ id: v.id }}
              label="Fechar versão"
              title="Fechar a versão"
              description="Depois de fechada, a versão não muda mais e pode servir de base ou de cálculo."
              confirmLabel="Fechar versão"
              variant="primary"
              needsReason={false}
            />
          ) : null
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={draft ? 'warn' : 'ok'}>{COST_SHEET_VERSION_STATUSES[v.status]}</Badge>
        {v.changeId ? (
          <Link
            href={`/contratos/alteracoes/${v.changeId}`}
            className="text-primary hover:underline"
          >
            Pedido {v.changeNumber}
          </Link>
        ) : null}
        {v.agreementValidFrom ? (
          <span className="text-fg-muted">
            Convenção de {formatDay(v.agreementValidFrom)}
            {v.agreementValidTo ? ` a ${formatDay(v.agreementValidTo)}` : ''}
          </span>
        ) : null}
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Por posto (mês)" value={money(v.monthlyPerPosition)} />
        <Stat label="Total mensal" value={money(v.monthlyTotal)} />
        <Stat label="Mão de obra por posto" value={money(v.laborPerPosition)} />
        <Stat label="Insumos por posto" value={money(v.suppliesPerPosition)} />
      </div>
      {draft && manage ? (
        <Card>
          <CardHeader
            title="Rubricas"
            description="Valores mensais por posto. Mão de obra (salário, benefícios e encargos) segue a convenção; insumos seguem o mercado."
          />
          <CostLinesEditor
            action={saveCostVersion}
            id={v.id}
            initial={{
              referenceDate: v.referenceDate,
              agreementValidFrom: v.agreementValidFrom ?? '',
              agreementValidTo: v.agreementValidTo ?? '',
              notes: v.notes ?? '',
            }}
            initialLines={v.lines.map((l) => ({
              module: l.module,
              component: l.component,
              kind: l.kind,
              amount: br(l.amount),
              percentage: br(l.percentage),
              baseNote: l.baseNote ?? '',
            }))}
          />
        </Card>
      ) : v.lines.length === 0 ? (
        <EmptyState title="Versão sem rubricas" />
      ) : (
        <div className="space-y-6">
          {modules.map((m) => (
            <Card key={m}>
              <CardHeader title={m} />
              <Table>
                <thead>
                  <tr>
                    <Th>Rubrica</Th>
                    <Th>Tipo</Th>
                    <Th className="text-right">%</Th>
                    <Th className="text-right">Valor por posto</Th>
                  </tr>
                </thead>
                <tbody>
                  {v.lines
                    .filter((l) => l.module === m)
                    .map((l) => (
                      <tr key={l.id}>
                        <Td>
                          {l.component}
                          {l.baseNote ? (
                            <span className="block text-xs text-fg-muted">{l.baseNote}</span>
                          ) : null}
                        </Td>
                        <Td>{COST_LINE_KINDS[l.kind]}</Td>
                        <Td className="text-right tabular-nums">
                          {l.percentage ? formatPct(l.percentage) : '—'}
                        </Td>
                        <Td className="text-right tabular-nums">{money(l.amount)}</Td>
                      </tr>
                    ))}
                </tbody>
              </Table>
            </Card>
          ))}
          {v.notes ? <p className="text-sm text-fg-muted">{v.notes}</p> : null}
        </div>
      )}
    </>
  );
}
