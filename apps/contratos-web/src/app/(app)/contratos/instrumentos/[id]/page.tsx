import {
  CADASTRAL_FIELDS,
  CHANGE_STATUSES,
  INSTRUMENT_KINDS,
  INSTRUMENT_STATUSES,
  type InstrumentDetail,
  type InstrumentPreview,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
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
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import {
  CHANGE_STATUS_TONE,
  INSTRUMENT_STATUS_TONE,
  changeLabel,
  formatPct,
  money,
} from '@/lib/changes-ui';
import { formatDay, formatQuantity } from '@/lib/contracts-ui';
import { warningList } from '@/lib/finance-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { HistoryList } from '../../../fiscalizacao/history-list';
import {
  cancelInstrument,
  formalizeInstrument,
  publishInstrument,
  signInstrument,
  updateInstrument,
} from '../../alteracoes/actions';
import {
  InstrumentEditDialog,
  InstrumentFormalizeDialog,
  InstrumentPublicationDialog,
  InstrumentSignDialog,
} from '../instrument-dialogs';

export const metadata = { title: 'Instrumento · Alterações contratuais · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Instrumento criado. Confira a simulação, registre a assinatura e formalize.',
  salvo: 'Instrumento atualizado.',
  assinado: 'Assinatura registrada.',
  formalizado: 'Instrumento formalizado. O contrato foi atualizado.',
  publicado: 'Publicação registrada.',
  cancelado: 'Instrumento cancelado. Os pedidos voltam a aguardar formalização.',
};

const ENTRY_KIND: Record<string, string> = {
  original: 'Original',
  prorrogacao: 'Prorrogação',
  prorrogacao_automatica: 'Prorrogação automática',
  reducao: 'Redução',
  correcao: 'Correção',
  acrescimo: 'Acréscimo',
  supressao: 'Supressão',
  item_novo: 'Item novo',
  reajuste: 'Reajuste',
  repactuacao: 'Repactuação',
  revisao: 'Revisão ou reequilíbrio',
  preco: 'Novo preço',
  outro: 'Outro',
};

const label = (k: string) => ENTRY_KIND[k] ?? k;

function Preview({ p }: { p: InstrumentPreview }) {
  return (
    <Card>
      <CardHeader
        title="Simulação dos efeitos"
        description="O que a formalização vai gravar no contrato, calculado pelo banco sem gravar nada."
      />
      {!p.ok ? (
        <p
          role="alert"
          className="mx-5 mt-4 rounded-lg border border-critical-line bg-critical-soft px-3 py-2 text-sm text-critical-fg"
        >
          {p.error ?? 'A formalização seria recusada.'}
        </p>
      ) : null}
      {p.limitExceeded ? (
        <p
          role="alert"
          className="mx-5 mt-4 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-sm text-warn-fg"
        >
          A alteração passa do limite legal configurado. A formalização exige fundamentação e
          permissão própria (art. 125).
        </p>
      ) : null}
      {p.messages.length ? (
        <ul className="mx-5 mt-4 list-disc space-y-0.5 pl-5 text-sm text-fg-muted">
          {p.messages.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      ) : null}
      <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <DetailItem
          label="Fim da vigência"
          value={`${formatDay(p.before.endsOn)} → ${p.after ? formatDay(p.after.endsOn) : '—'}`}
        />
        <DetailItem
          label="Valor vigente"
          value={`${money(p.before.currentValue)} → ${p.after ? money(p.after.currentValue) : '—'}`}
        />
        <DetailItem
          label="Acréscimos acumulados"
          value={`${formatPct(p.after?.limits.additionsPct ?? p.before.limits.additionsPct)} de ${p.additionsLimit ? formatPct(p.additionsLimit) : 'sem limite configurado'}`}
        />
        <DetailItem
          label="Supressões acumuladas"
          value={`${formatPct(p.after?.limits.suppressionsPct ?? p.before.limits.suppressionsPct)} de ${p.suppressionsLimit ? formatPct(p.suppressionsLimit) : 'sem limite configurado'}`}
        />
        {Number(p.retroactiveAmount) !== 0 ? (
          <DetailItem label="Retroativo estimado" value={money(p.retroactiveAmount)} />
        ) : null}
      </dl>
      {p.termEntries.length +
        p.itemEntries.length +
        p.valueEntries.length +
        p.cadastralEntries.length >
      0 ? (
        <Table>
          <caption className="sr-only">Lançamentos simulados</caption>
          <thead>
            <tr>
              <Th>Livro</Th>
              <Th>Lançamento</Th>
              <Th>Efeitos</Th>
              <Th className="text-right">Valor</Th>
            </tr>
          </thead>
          <tbody>
            {p.termEntries.map((e, i) => (
              <tr key={`t${i}`}>
                <Td>Vigência</Td>
                <Td>
                  {label(e.kind)} até {formatDay(e.endsOn)}
                </Td>
                <Td>{formatDay(e.effectiveOn)}</Td>
                <Td className="text-right">—</Td>
              </tr>
            ))}
            {p.itemEntries.map((e, i) => (
              <tr key={`i${i}`}>
                <Td>Itens</Td>
                <Td>
                  {label(e.kind)}: {e.itemDescription}
                  <span className="block text-xs text-fg-muted">
                    {Number(e.quantityDelta) !== 0 ? `qtd. ${formatQuantity(e.quantityDelta)}` : ''}
                    {e.unitPrice ? ` preço ${e.unitPrice.replace('.', ',')}` : ''}
                  </span>
                </Td>
                <Td>{formatDay(e.effectiveOn)}</Td>
                <Td className="text-right">—</Td>
              </tr>
            ))}
            {p.valueEntries.map((e, i) => (
              <tr key={`v${i}`}>
                <Td>Valores</Td>
                <Td>
                  {label(e.kind)}
                  <span className="block text-xs text-fg-muted">{e.description}</span>
                </Td>
                <Td>{formatDay(e.effectiveOn)}</Td>
                <Td className="text-right tabular-nums">{money(e.amount)}</Td>
              </tr>
            ))}
            {p.cadastralEntries.map((e, i) => (
              <tr key={`c${i}`}>
                <Td>Cadastro</Td>
                <Td>
                  {CADASTRAL_FIELDS[e.field]}
                  <span className="block text-xs text-fg-muted">
                    {e.before ? `${e.before} → ${e.after}` : e.after}
                  </span>
                </Td>
                <Td>—</Td>
                <Td className="text-right">—</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : null}
    </Card>
  );
}

export default async function InstrumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<InstrumentDetail>(`/v1/instruments/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const i = result.data;
  const draft = i.status === 'rascunho';
  const docKind = i.kind === 'registro' ? 'outro' : i.kind;
  const common = { id: i.id, contractId: i.contractId };
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Contratos', href: '/contratos' },
          { label: i.contractNumber, href: `/contratos/${i.contractId}?aba=alteracoes` },
          { label: i.label },
        ]}
      />
      <PageHeader
        title={`${i.label[0]!.toUpperCase()}${i.label.slice(1)}`}
        description={`Contrato ${i.contractNumber}${i.summary ? ` · ${i.summary}` : ''}`}
        action={
          <div className="flex flex-wrap gap-2">
            {draft && i.canFormalize ? (
              <InstrumentFormalizeDialog
                action={formalizeInstrument}
                {...common}
                limitExceeded={i.preview?.limitExceeded ?? false}
              />
            ) : null}
            {i.awaitingPublication && can(me, 'contracts:change:formalize') ? (
              <InstrumentPublicationDialog action={publishInstrument} {...common} label={i.label} />
            ) : null}
            {draft && i.canManage ? (
              <>
                <InstrumentSignDialog
                  action={signInstrument}
                  {...common}
                  label={i.label}
                  documentKind={docKind}
                  signedOn={i.signedOn}
                />
                <InstrumentEditDialog
                  action={updateInstrument}
                  id={i.id}
                  initial={{
                    summary: i.summary ?? '',
                    legalBasis: i.legalBasis ?? '',
                    effectsStartOn: i.effectsStartOn,
                    publicationRequired: i.publicationRequired,
                  }}
                />
              </>
            ) : null}
            {i.kind !== 'registro' ? (
              <Link
                href={`/contratos/alteracoes/minuta?instrumento=${i.id}`}
                className={buttonClass('ghost')}
              >
                Minuta
              </Link>
            ) : null}
            {draft && i.canManage ? (
              <ReasonAction
                action={cancelInstrument}
                fields={{ id: i.id }}
                label="Cancelar"
                title="Cancelar o instrumento"
                description="Os pedidos ligados voltam a aguardar formalização."
                confirmLabel="Cancelar instrumento"
                variant="danger"
              />
            ) : null}
          </div>
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <Warnings items={warningList(sp.aviso)} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone={INSTRUMENT_STATUS_TONE[i.status]}>{INSTRUMENT_STATUSES[i.status]}</Badge>
        <Badge tone="neutral">{INSTRUMENT_KINDS[i.kind]}</Badge>
        {i.awaitingPublication ? <Badge tone="warn">Aguardando publicação</Badge> : null}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {i.preview ? <Preview p={i.preview} /> : null}
          <Card>
            <CardHeader title="Pedidos formalizados por este instrumento" />
            {i.changes.length === 0 ? (
              <EmptyState title="Nenhum pedido ligado" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Pedido</Th>
                    <Th>Tipo</Th>
                    <Th className="text-right">Aprovado</Th>
                    <Th>Situação</Th>
                  </tr>
                </thead>
                <tbody>
                  {i.changes.map((c) => (
                    <tr key={c.id}>
                      <Td>
                        <Link
                          href={`/contratos/alteracoes/${c.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {changeLabel(c)}
                        </Link>
                      </Td>
                      <Td>
                        {c.type.name}
                        <span className="block max-w-80 truncate text-xs text-fg-muted">
                          {c.description}
                        </span>
                      </Td>
                      <Td className="text-right tabular-nums">
                        {c.approvedAmount ? money(c.approvedAmount) : '—'}
                      </Td>
                      <Td>
                        <Badge tone={CHANGE_STATUS_TONE[c.status]}>
                          {CHANGE_STATUSES[c.status]}
                        </Badge>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem label="Início dos efeitos" value={formatDay(i.effectsStartOn)} />
              <DetailItem label="Fundamento legal" value={i.legalBasis ?? '—'} />
              <DetailItem
                label="Assinatura"
                value={
                  i.signedOn ? (
                    <>
                      {formatDay(i.signedOn)}
                      {i.signedDocumentId ? (
                        <>
                          {' · '}
                          <a
                            href={`/contratos/documentos/${i.signedDocumentId}/arquivo`}
                            className="text-primary hover:underline"
                          >
                            arquivo
                          </a>
                        </>
                      ) : null}
                    </>
                  ) : (
                    'Não registrada'
                  )
                }
              />
              <DetailItem
                label="Publicação"
                value={
                  !i.publicationRequired ? (
                    'Não exigida'
                  ) : i.publishedOn ? (
                    <>
                      {formatDay(i.publishedOn)} · {i.publicationReference}
                      {i.publicationDocumentId ? (
                        <>
                          {' · '}
                          <a
                            href={`/contratos/documentos/${i.publicationDocumentId}/arquivo`}
                            className="text-primary hover:underline"
                          >
                            comprovante
                          </a>
                        </>
                      ) : null}
                    </>
                  ) : (
                    'Pendente'
                  )
                }
              />
              {i.formalizedAt ? (
                <DetailItem
                  label="Formalização"
                  value={`${formatDateTime(i.formalizedAt)} · ${i.formalizedBy ?? '—'}`}
                />
              ) : null}
              {i.statusReason ? <DetailItem label="Motivo" value={i.statusReason} /> : null}
            </dl>
          </Card>
          <HistoryList
            entries={i.history}
            labels={INSTRUMENT_STATUSES}
            createdLabel="Instrumento criado"
          />
        </div>
      </div>
    </>
  );
}
