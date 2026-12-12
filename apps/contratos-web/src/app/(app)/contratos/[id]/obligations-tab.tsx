import {
  type ContractDetail,
  type ContractObligations,
  OBLIGATION_FINAL,
  OBLIGATION_PERIODICITY,
  OBLIGATION_STATUS,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState } from '@nexmind/ui';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { load } from '@/lib/load';
import { OBLIGATION_TONE } from '@/lib/portal-ui';
import { obligationNextPeriod } from './work-actions';
import { ObligationDialog, ObligationStatusDialog, ObligationValidateDialog } from './work-forms';

/**
 * Aba "Obrigações": o que a contratada precisa cumprir, como se comprova e até quando. A
 * contratada envia a comprovação pelo portal; a decisão de cumprimento é do servidor.
 */
export async function ObligationsTab({ c }: { c: ContractDetail }) {
  const res = await load(() => api<ContractObligations>(`/v1/contracts/${c.id}/obligations`));
  if (res.error) return <Problem error={res.error} />;
  const { items, itemOptions, can } = res.data;
  const writable = !['draft', 'cancelled', 'closed'].includes(c.status);

  return (
    <Card>
      <CardHeader
        title="Obrigações do contrato"
        description="Prazo, critério de cumprimento e evidência exigida. A contratada vê e envia a comprovação pelo portal, mas só leva a obrigação até “em análise”."
        action={
          can.manage && writable ? <ObligationDialog contractId={c.id} items={itemOptions} /> : null
        }
      />
      {items.length === 0 ? (
        <EmptyState
          title="Nenhuma obrigação cadastrada"
          description={
            can.manage ? 'Cadastre as obrigações que precisam de comprovação.' : undefined
          }
        />
      ) : (
        <ul className="divide-y divide-line">
          {items.map((o) => {
            const final = OBLIGATION_FINAL.includes(o.status);
            return (
              <li key={o.id} className="space-y-2 p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <Link
                      href={`/contratos/${c.id}/obrigacoes/${o.id}`}
                      className="font-medium underline"
                    >
                      {o.code} · {o.title}
                    </Link>
                    <p className="text-xs text-fg-muted">
                      {OBLIGATION_PERIODICITY[o.periodicity]} · prazo {formatDay(o.dueOn)}
                      {o.contractItem ? ` · ${o.contractItem.label}` : ''}
                      {o.stage ? ` · etapa ${o.stage}` : ''}
                    </p>
                  </div>
                  <span className="flex flex-wrap gap-1">
                    <Badge tone={OBLIGATION_TONE[o.status]}>{OBLIGATION_STATUS[o.status]}</Badge>
                    {o.overdue ? <Badge tone="critical">Prazo vencido</Badge> : null}
                  </span>
                </div>
                <p className="text-fg-muted">
                  <span className="font-medium text-fg">Critério:</span> {o.criterion}
                  {o.evidenceRequired ? ` · evidência: ${o.evidenceRequired}` : ''}
                </p>
                {o.statusReason ? (
                  <p className="text-xs text-fg-muted">Motivo: {o.statusReason}</p>
                ) : null}
                {o.validatedAt ? (
                  <p className="text-xs text-fg-muted">
                    Decidido por {o.validatedBy ?? '—'} em {formatDay(o.validatedAt.slice(0, 10))}
                  </p>
                ) : null}
                {writable ? (
                  <div className="flex flex-wrap gap-2">
                    {can.manage && !final ? (
                      <>
                        <ObligationDialog contractId={c.id} items={itemOptions} obligation={o} />
                        <ObligationStatusDialog contractId={c.id} obligation={o} />
                      </>
                    ) : null}
                    {can.validate && !final ? (
                      <ObligationValidateDialog contractId={c.id} obligation={o} />
                    ) : null}
                    {can.manage && final && o.periodicity !== 'unica' ? (
                      <ReasonAction
                        action={obligationNextPeriod}
                        fields={{ contractId: c.id, id: o.id }}
                        label="Abrir próximo período"
                        title={`Próximo período de ${o.code}`}
                        description="A obrigação volta a “pendente” com o prazo do período seguinte. A decisão anterior fica no histórico."
                        confirmLabel="Abrir período"
                        needsReason={false}
                      />
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
