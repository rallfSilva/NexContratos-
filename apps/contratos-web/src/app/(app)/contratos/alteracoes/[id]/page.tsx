import {
  CHANGE_ACTIONS,
  CHANGE_DECISIONS,
  CHANGE_INITIATIVES,
  CHANGE_ORIGINS,
  CHANGE_STATUSES,
  CHANGE_STEP_ACTIONS,
  CHANGE_TRACKS,
  type ChangeAction,
  type ChangeDetail,
  CONTRACT_DOCUMENT_KINDS,
  type ContractDocumentList,
  INSTRUMENT_KINDS,
  LIMIT_SCOPES,
  OPINION_KINDS,
  OPINION_STEP,
  type OpinionKind,
  WORKFLOW_STEPS,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Stat,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { Warnings } from '@/components/finance-notes';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { CHANGE_STATUS_TONE, changeLabel, lineSummary, money } from '@/lib/changes-ui';
import { formatDay } from '@/lib/contracts-ui';
import { warningList } from '@/lib/finance-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { HistoryList } from '../../../fiscalizacao/history-list';
import { attachChangeDocument, changeStep } from '../actions';
import { ChangeDocumentDialog, ChangeStepDialog } from '../change-dialogs';

export const metadata = { title: 'Pedido de alteração · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Pedido registrado.',
  salvo: 'Pedido atualizado.',
  documento: 'Documento anexado ao pedido.',
  instruir: 'Instrução iniciada.',
  encaminhar: 'Pedido encaminhado.',
  devolver: 'Pedido devolvido.',
  solicitar_documentos: 'Pedido de documentos registrado.',
  manifestar: 'Manifestação registrada.',
  enviar_decisao: 'Pedido enviado para decisão.',
  decidir: 'Decisão registrada.',
  cancelar: 'Pedido cancelado.',
  encerrar: 'Pedido encerrado.',
};

const HELP: Record<ChangeAction, string> = {
  instruir: 'O pedido passa a em instrução e segue o fluxo configurado para o tipo.',
  encaminhar: 'Escolha a próxima etapa. O prazo da etapa entra nos alertas.',
  devolver: 'Volta para uma etapa já cumprida, com o motivo.',
  solicitar_documentos: 'O pedido fica aguardando documentos até a próxima manifestação.',
  manifestar: 'A manifestação cumpre a etapa correspondente do fluxo.',
  enviar_decisao: 'Só com as etapas obrigatórias cumpridas. Quem pediu não decide.',
  decidir:
    'Quem registrou o pedido não pode decidi-lo. A decisão não altera o contrato: isso acontece na formalização do instrumento.',
  cancelar: 'O pedido deixa de valer. O registro continua consultável.',
  encerrar: 'Encerra o pedido indeferido ou já formalizado.',
};

const enc = encodeURIComponent;

export default async function ChangePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<ChangeDetail>(`/v1/contract-changes/${enc(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const c = result.data;
  const docs = await load(() =>
    api<ContractDocumentList>(`/v1/contracts/${enc(c.contract.id)}/documents`),
  );
  const changeDocs = (docs.data?.items ?? []).filter((d) => d.changeId === c.id);

  const done = new Set(c.workflow.filter((w) => w.done).map((w) => w.stepCode));
  const forward = Object.fromEntries(
    c.workflow
      .filter((w) => w.stepCode !== 'registro' && !w.current)
      .map((w) => [w.stepCode, `${WORKFLOW_STEPS[w.stepCode]}${w.done ? ' (cumprida)' : ''}`]),
  );
  const back = Object.fromEntries(
    c.workflow
      .filter((w) => done.has(w.stepCode) && !w.current && w.stepCode !== 'registro')
      .map((w) => [w.stepCode, WORKFLOW_STEPS[w.stepCode]]),
  );
  const inFlow = new Set(c.workflow.map((w) => w.stepCode));
  const opinions = Object.fromEntries(
    (Object.keys(OPINION_KINDS) as OpinionKind[])
      .filter((k) => inFlow.has(OPINION_STEP[k]))
      .map((k) => [k, OPINION_KINDS[k]]),
  );
  const decisionLines = c.lines.map((l) => ({
    id: l.id,
    nature: l.nature,
    label: `${l.position}. ${lineSummary(l)}`,
  }));
  const label = changeLabel(c);
  const awaitingInstrument =
    ['deferida', 'deferida_parcialmente'].includes(c.status) && !c.instrumentId;
  const docsAllowed = can(me, 'contracts:document:manage');

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Gestão contratual' },
          { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
          { label: label },
        ]}
      />
      <PageHeader
        title={`Pedido de alteração ${label}`}
        description={`${c.type.name} · Contrato ${c.contract.number} · ${c.contract.supplierName}`}
        action={
          <div className="flex flex-wrap gap-2">
            {c.allowedActions.map((a) => (
              <ChangeStepDialog
                key={a}
                action={changeStep}
                id={c.id}
                contractId={c.contract.id}
                label={CHANGE_ACTIONS[a]}
                title={`${CHANGE_ACTIONS[a]} · pedido ${label}`}
                description={HELP[a]}
                step={a}
                steps={a === 'devolver' ? back : forward}
                opinions={opinions}
                lines={decisionLines}
                primary={a === 'decidir' || a === 'enviar_decisao' || a === 'instruir'}
              />
            ))}
            {c.canEdit ? (
              <Link
                href={`/contratos/alteracoes/${c.id}/editar`}
                className={buttonClass('secondary')}
              >
                Editar
              </Link>
            ) : null}
            {['reajuste', 'repactuacao', 'reequilibrio'].includes(c.track) ? (
              <Link
                href={`/contratos/alteracoes/${c.id}/calculo`}
                className={buttonClass('secondary')}
              >
                Cálculo
              </Link>
            ) : null}
            <Link
              href={`/contratos/alteracoes/minuta?pedido=${c.id}`}
              className={buttonClass('ghost')}
            >
              Minuta
            </Link>
          </div>
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <Warnings items={warningList(sp.aviso)} />
      <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={CHANGE_STATUS_TONE[c.status]}>{CHANGE_STATUSES[c.status]}</Badge>
        <Badge tone="neutral">{CHANGE_TRACKS[c.track]}</Badge>
        {c.overdue ? <Badge tone="critical">Etapa atrasada</Badge> : null}
        {c.currentStep ? (
          <span className="text-fg-muted">
            Etapa atual: {WORKFLOW_STEPS[c.currentStep]}
            {c.stepDueOn ? ` · prazo ${formatDay(c.stepDueOn)}` : ''}
          </span>
        ) : null}
      </div>
      {awaitingInstrument ? (
        <p className="mb-6 rounded-lg border border-line bg-info-soft px-3 py-2 text-sm text-info-fg">
          Pedido deferido. Para alterar o contrato, prepare o{' '}
          {INSTRUMENT_KINDS[c.plannedInstrument].toLowerCase()} na{' '}
          <Link
            href={`/contratos/${c.contract.id}?aba=alteracoes`}
            className="font-medium underline"
          >
            aba Alterações do contrato
          </Link>
          .
        </p>
      ) : null}
      {c.requestedAmount || c.analyzedAmount || c.approvedAmount ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <Stat label="Valor pedido" value={c.requestedAmount ? money(c.requestedAmount) : '—'} />
          <Stat label="Valor analisado" value={c.analyzedAmount ? money(c.analyzedAmount) : '—'} />
          <Stat label="Valor aprovado" value={c.approvedAmount ? money(c.approvedAmount) : '—'} />
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="Pedido" />
            <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2">
                <DetailItem label="Descrição" value={c.description} />
              </div>
              <div className="sm:col-span-2">
                <DetailItem label="Justificativa" value={c.justification} />
              </div>
              {c.facts ? (
                <div className="sm:col-span-2">
                  <DetailItem
                    label="Fatos"
                    value={`${c.facts}${c.eventsStartOn ? ` (desde ${formatDay(c.eventsStartOn)}${c.eventsEndOn ? ` até ${formatDay(c.eventsEndOn)}` : ''})` : ''}`}
                  />
                </div>
              ) : null}
              <DetailItem label="Fundamento legal" value={c.legalBasis ?? '—'} />
              <DetailItem
                label="Instrumento previsto"
                value={INSTRUMENT_KINDS[c.plannedInstrument]}
              />
              <DetailItem label="Origem" value={c.origin ? CHANGE_ORIGINS[c.origin] : '—'} />
              <DetailItem label="Iniciativa" value={CHANGE_INITIATIVES[c.initiative]} />
              <DetailItem label="Data do pedido" value={formatDay(c.requestedOn)} />
              <DetailItem label="Limite aplicável" value={LIMIT_SCOPES[c.limitScope]} />
              {c.orgUnit ? <DetailItem label="Unidade demandante" value={c.orgUnit.name} /> : null}
              {c.instrumentChoiceReason ? (
                <DetailItem label="Escolha do instrumento" value={c.instrumentChoiceReason} />
              ) : null}
              {c.decision ? (
                <div className="sm:col-span-2">
                  <DetailItem
                    label="Decisão"
                    value={`${CHANGE_DECISIONS[c.decision]}${c.decisionBasis ? `: ${c.decisionBasis}` : ''} (${c.decidedBy ?? '—'}${c.decidedAt ? `, ${formatDateTime(c.decidedAt)}` : ''})`}
                  />
                </div>
              ) : null}
              {c.statusReason ? <DetailItem label="Motivo" value={c.statusReason} /> : null}
              {c.instrumentId ? (
                <DetailItem
                  label="Instrumento"
                  value={
                    <Link
                      href={`/contratos/instrumentos/${c.instrumentId}`}
                      className="text-primary hover:underline"
                    >
                      Abrir instrumento
                    </Link>
                  }
                />
              ) : null}
            </dl>
          </Card>

          <Card>
            <CardHeader
              title="Alterações identificadas"
              description="Pedido, análise e aprovação de cada alteração. O estimado usa o preço vigente."
            />
            {c.lines.length === 0 ? (
              <EmptyState title="Nenhuma alteração identificada" />
            ) : (
              <Table>
                <caption className="sr-only">Alterações identificadas</caption>
                <thead>
                  <tr>
                    <Th>Alteração</Th>
                    <Th className="text-right">Estimado</Th>
                    <Th className="text-right">Pedido</Th>
                    <Th className="text-right">Aprovado</Th>
                  </tr>
                </thead>
                <tbody>
                  {c.lines.map((l) => (
                    <tr key={l.id}>
                      <Td>
                        {l.position}. {lineSummary(l)}
                        {l.textAfter ? (
                          <span className="block text-xs text-fg-muted">
                            Nova redação: {l.textAfter}
                          </span>
                        ) : null}
                        {l.description ? (
                          <span className="block text-xs text-fg-muted">{l.description}</span>
                        ) : null}
                        {l.effectsOn ? (
                          <span className="block text-xs text-fg-muted">
                            Efeitos a partir de {formatDay(l.effectsOn)}
                          </span>
                        ) : null}
                      </Td>
                      <Td className="text-right tabular-nums">
                        {l.estimatedAmount ? money(l.estimatedAmount) : '—'}
                      </Td>
                      <Td className="text-right tabular-nums">
                        {l.requestedAmount ? money(l.requestedAmount) : '—'}
                      </Td>
                      <Td className="text-right tabular-nums">
                        {l.approvedAmount ? money(l.approvedAmount) : '—'}
                        {l.approvedQuantityDelta ? (
                          <span className="block text-xs text-fg-muted">
                            qtd. {l.approvedQuantityDelta.replace('.', ',')}
                          </span>
                        ) : null}
                        {l.approvedUnitPrice ? (
                          <span className="block text-xs text-fg-muted">
                            preço {l.approvedUnitPrice.replace('.', ',')}
                          </span>
                        ) : null}
                        {l.approvedTermEnds ? (
                          <span className="block text-xs text-fg-muted">
                            até {formatDay(l.approvedTermEnds)}
                          </span>
                        ) : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <Card>
            <CardHeader title="Tramitação" description="Despachos, manifestações e decisões." />
            {c.steps.length === 0 ? (
              <EmptyState title="Nenhum despacho ainda" />
            ) : (
              <ol className="divide-y divide-line">
                {c.steps.map((s) => (
                  <li key={s.id} className="p-4 text-sm">
                    <p className="font-medium text-fg">
                      {s.opinionKind ? OPINION_KINDS[s.opinionKind] : CHANGE_STEP_ACTIONS[s.action]}
                      {s.stepCode ? ` · ${WORKFLOW_STEPS[s.stepCode]}` : ''}
                      {s.toStatus && s.toStatus !== s.fromStatus
                        ? ` · ${CHANGE_STATUSES[s.toStatus]}`
                        : ''}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-fg">{s.text}</p>
                    <p className="mt-1 text-xs text-fg-muted">
                      {formatDateTime(s.createdAt)} · {s.createdBy ?? 'sistema'}
                      {s.dueOn ? ` · prazo ${formatDay(s.dueOn)}` : ''}
                      {s.documentId ? (
                        <>
                          {' · '}
                          <a
                            href={`/contratos/documentos/${s.documentId}/arquivo`}
                            className="text-primary hover:underline"
                          >
                            arquivo
                          </a>
                        </>
                      ) : null}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Fluxo" />
            <ol className="space-y-2 p-5 text-sm">
              {c.workflow.map((w) => (
                <li key={w.stepCode} className="flex items-start gap-2">
                  <span aria-hidden="true">{w.done ? '✓' : w.current ? '●' : '○'}</span>
                  <span className={w.current ? 'font-medium text-heading' : 'text-fg'}>
                    {WORKFLOW_STEPS[w.stepCode]}
                    {!w.required ? <span className="text-fg-muted"> (opcional)</span> : null}
                    <span className="sr-only">
                      {w.done ? ' (cumprida)' : w.current ? ' (atual)' : ' (pendente)'}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </Card>
          <Card>
            <CardHeader
              title="Documentos do pedido"
              action={
                docsAllowed && c.status !== 'cancelada' ? (
                  <ChangeDocumentDialog
                    action={attachChangeDocument}
                    id={c.id}
                    contractId={c.contract.id}
                  />
                ) : undefined
              }
            />
            {changeDocs.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhum documento anexado.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {changeDocs.map((d) => (
                  <li key={d.id} className="p-4">
                    <a
                      href={`/contratos/documentos/${d.id}/arquivo`}
                      className="font-medium text-primary hover:underline"
                    >
                      {d.title}
                    </a>
                    <span className="block text-xs text-fg-muted">
                      {CONTRACT_DOCUMENT_KINDS[d.kind]} · {formatDateTime(d.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <HistoryList
            entries={c.history}
            labels={CHANGE_STATUSES}
            createdLabel={`Pedido registrado por ${c.createdBy ?? '—'}`}
          />
        </div>
      </div>
    </>
  );
}
