import {
  COST_LINE_KINDS,
  COST_SHEET_VERSION_KINDS,
  type CostSheetComparison,
} from '@nexmind/contracts';
import { Card, CardHeader, PageHeader, Stat, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatPct, money } from '@/lib/changes-ui';

import { load } from '@/lib/load';
import { isUuid } from '../../../../fiscalizacao/contract-picker';

export const metadata = { title: 'Comparar versões da planilha · NexContratos' };

export default async function CompareCostVersionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ de?: string; para?: string }>;
}) {
  const [{ id }, p] = await Promise.all([params, searchParams]);
  if (!isUuid(p.de) || !isUuid(p.para)) {
    return <p className="text-sm text-fg-muted">Escolha as duas versões a comparar.</p>;
  }
  const result = await load(() =>
    api<CostSheetComparison>(
      `/v1/cost-sheets/${encodeURIComponent(id)}/compare?from=${p.de}&to=${p.para}`,
    ),
  );
  if (result.error) return <Problem error={result.error} />;
  const r = result.data;
  const tag = (v: CostSheetComparison['from']) =>
    `v${v.version} (${COST_SHEET_VERSION_KINDS[v.kind]})`;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Contratos', href: '/contratos' },
          { label: 'Planilhas de custo' },
          { label: 'Comparar' },
        ]}
      />
      <PageHeader
        title={`${r.category}: ${tag(r.from)} → ${tag(r.to)}`}
        description="Diferença por rubrica, em valores mensais por posto."
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Mão de obra" value={money(r.laborDifference)} />
        <Stat label="Insumos" value={money(r.suppliesDifference)} />
        <Stat label="Demais" value={money(r.otherDifference)} />
        <Stat label="Por posto" value={money(r.monthlyPerPositionDifference)} />
        <Stat label="Total mensal" value={money(r.monthlyTotalDifference)} />
      </div>
      <Card>
        <CardHeader title="Rubricas" />
        <Table>
          <caption className="sr-only">Comparação das rubricas</caption>
          <thead>
            <tr>
              <Th>Rubrica</Th>
              <Th>Tipo</Th>
              <Th className="text-right">{tag(r.from)}</Th>
              <Th className="text-right">{tag(r.to)}</Th>
              <Th className="text-right">Diferença</Th>
              <Th className="text-right">Variação</Th>
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={`${l.module}|${l.component}`}>
                <Td>
                  {l.component}
                  <span className="block text-xs text-fg-muted">{l.module}</span>
                </Td>
                <Td>{COST_LINE_KINDS[l.kind]}</Td>
                <Td className="text-right tabular-nums">{money(l.from)}</Td>
                <Td className="text-right tabular-nums">{money(l.to)}</Td>
                <Td className="text-right tabular-nums">{money(l.difference)}</Td>
                <Td className="text-right tabular-nums">
                  {l.variation === null ? 'nova' : formatPct(l.variation)}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
