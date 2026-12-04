import {
  type ChangeListResult,
  type ContractDetail,
  COST_SHEET_VERSION_KINDS,
  COST_SHEET_VERSION_STATUSES,
  type CostSheet,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { changeLabel, money } from '@/lib/changes-ui';
import { formatDay, formatQuantity } from '@/lib/contracts-ui';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createCostSheet, createCostVersion } from '../../planilhas/actions';
import { CostSheetCreateDialog, CostVersionDialog } from '../../planilhas/sheet-dialogs';

export const metadata = { title: 'Planilhas de custo · NexContratos' };

const enc = encodeURIComponent;

const OK: Record<string, string> = { planilha: 'Planilha criada. Registre a versão original.' };

export default async function CostSheetsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, contract, sheets, changes] = await Promise.all([
    getMe(),
    load(() => api<ContractDetail>(`/v1/contracts/${enc(id)}`)),
    load(() => api<{ items: CostSheet[] }>(`/v1/contracts/${enc(id)}/cost-sheets`)),
    load(() => api<ChangeListResult>(`/v1/contract-changes?contractId=${enc(id)}&pageSize=200`)),
  ]);
  if (contract.error) return <Problem error={contract.error} />;
  const c = contract.data;
  const manage =
    can(me, 'contracts:price_adjustment:manage') || can(me, 'contracts:rebalancing:manage');
  const changeOptions = Object.fromEntries(
    (changes.data?.items ?? [])
      .filter((x) => x.track === 'repactuacao' || x.track === 'reequilibrio')
      .map((x) => [x.id, `${changeLabel(x)} · ${x.type.name}`]),
  );
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Contratos', href: '/contratos' },
          { label: c.number, href: `/contratos/${c.id}?aba=alteracoes` },
          { label: 'Planilhas de custo' },
        ]}
      />
      <PageHeader
        title="Planilhas de custo"
        description={`Contrato ${c.number} · ${c.supplier.name}. Base da repactuação (art. 135) e do reequilíbrio: cada versão fica guardada e é comparada com a de partida.`}
        action={
          manage ? (
            <CostSheetCreateDialog
              action={createCostSheet}
              contractId={c.id}
              items={Object.fromEntries(
                (c.items ?? []).map((it) => [it.id, `${it.position}. ${it.description}`]),
              )}
            />
          ) : null
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      {sheets.error ? (
        <Problem error={sheets.error} />
      ) : sheets.data.items.length === 0 ? (
        <EmptyState
          title="Nenhuma planilha de custos"
          description="Cadastre uma planilha por categoria profissional, com a versão original da proposta vencedora."
        />
      ) : (
        <div className="space-y-6">
          {sheets.data.items.map((s) => (
            <section key={s.id} aria-label={`Planilha ${s.category}`}>
              <Card>
                <CardHeader
                  title={s.category}
                  description={[
                    `${formatQuantity(s.positions)} posto(s)`,
                    s.cboCode ? `CBO ${s.cboCode}` : null,
                    s.workload,
                    s.collectiveAgreement,
                    s.contractItem ? `item: ${s.contractItem.description}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  action={
                    manage ? (
                      <CostVersionDialog
                        action={createCostVersion}
                        sheetId={s.id}
                        today={todayIso()}
                        changes={changeOptions}
                        versions={Object.fromEntries(
                          s.versions.map((v) => [
                            v.id,
                            `v${v.version} · ${COST_SHEET_VERSION_KINDS[v.kind]}`,
                          ]),
                        )}
                      />
                    ) : undefined
                  }
                />
                {s.versions.length === 0 ? (
                  <p className="p-5 text-sm text-fg-muted">Nenhuma versão registrada.</p>
                ) : (
                  <>
                    <Table>
                      <caption className="sr-only">Versões da planilha {s.category}</caption>
                      <thead>
                        <tr>
                          <Th>Versão</Th>
                          <Th>Referência</Th>
                          <Th>Pedido</Th>
                          <Th className="text-right">Por posto</Th>
                          <Th className="text-right">Total mensal</Th>
                          <Th>Situação</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.versions.map((v) => (
                          <tr key={v.id}>
                            <Td>
                              <Link
                                href={`/contratos/planilhas/versoes/${v.id}`}
                                className="font-medium text-primary hover:underline"
                              >
                                v{v.version} · {COST_SHEET_VERSION_KINDS[v.kind]}
                              </Link>
                            </Td>
                            <Td>{formatDay(v.referenceDate)}</Td>
                            <Td>
                              {v.changeId ? (
                                <Link
                                  href={`/contratos/alteracoes/${v.changeId}`}
                                  className="hover:underline"
                                >
                                  {v.changeNumber}
                                </Link>
                              ) : (
                                '—'
                              )}
                            </Td>
                            <Td className="text-right tabular-nums">
                              {money(v.monthlyPerPosition)}
                            </Td>
                            <Td className="text-right tabular-nums">{money(v.monthlyTotal)}</Td>
                            <Td>
                              <Badge tone={v.status === 'fechada' ? 'ok' : 'warn'}>
                                {COST_SHEET_VERSION_STATUSES[v.status]}
                              </Badge>
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                    {s.versions.length > 1 ? (
                      <form
                        method="get"
                        action={`/contratos/planilhas/${s.id}/comparar`}
                        className="flex flex-wrap items-end gap-3 border-t border-line p-5"
                      >
                        {(['de', 'para'] as const).map((k, idx) => (
                          <Field
                            key={k}
                            label={k === 'de' ? 'Comparar' : 'com'}
                            htmlFor={`${s.id}-${k}`}
                          >
                            <select
                              id={`${s.id}-${k}`}
                              name={k}
                              defaultValue={idx === 0 ? s.versions[0]?.id : s.versions.at(-1)?.id}
                              className={inputClass}
                            >
                              {s.versions.map((v) => (
                                <option key={v.id} value={v.id}>
                                  v{v.version} · {COST_SHEET_VERSION_KINDS[v.kind]}
                                </option>
                              ))}
                            </select>
                          </Field>
                        ))}
                        <button type="submit" className={buttonClass('secondary')}>
                          Comparar
                        </button>
                      </form>
                    ) : null}
                  </>
                )}
              </Card>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
