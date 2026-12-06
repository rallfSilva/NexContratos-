import {
  BIDDING_MODALITIES,
  CONTRACT_DOCUMENT_KINDS,
  CONTRACT_DOCUMENT_STATUSES,
  CONTRACT_EVENT_TYPES,
  type ContractDetail,
  type ContractDocumentList,
  type ContractEventList,
  type ContractValueLedger,
  type DesignableMember,
  DESIGNATION_ROLES,
  DESIGNATION_STATES,
  type DesignationState,
  EXTENSION_POSSIBILITIES,
  INSTRUMENT_TYPES,
  LEGAL_REGIMES,
  PROCUREMENT_ORIGINS,
  TERM_UNITS,
  VALIDITY_REGIMES,
  VALUE_ENTRY_KINDS,
} from '@nexmind/contracts';
import { Badge, type BadgeTone, Card, CardHeader, EmptyState, Table, Td, Th } from '@nexmind/ui';
import { Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { endsLabel, formatDay, formatMoney, formatQuantity } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import {
  addContractDocument,
  cancelContractDocument,
  designate,
  removeItem,
  revokeDesignation,
  saveItem,
} from '../actions';
import { DesignationForm } from './designation-form';
import { DocumentDialog } from './document-dialog';
import { ItemDialog } from './item-dialog';

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="mt-0.5 font-medium text-fg">{children}</dd>
    </div>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2 lg:grid-cols-3">{children}</dl>;
}

const dash = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : String(v);

const STATE_TONE: Record<DesignationState, BadgeTone> = {
  vigente: 'ok',
  futura: 'info',
  encerrada: 'neutral',
  revogada: 'neutral',
};

const DOC_TONE = { current: 'ok', superseded: 'neutral', cancelled: 'critical' } as const;

// ---------------------------------------------------------------------- resumo
export function SummaryTab({ c }: { c: ContractDetail }) {
  const active = c.designations?.filter((d) => d.state === 'vigente') ?? null;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Visão geral" />
        <Facts>
          <Item label="Fornecedor">
            <Link href={`/fornecedores/${c.supplier.id}`} className="text-primary hover:underline">
              {c.supplier.name}
            </Link>
          </Item>
          <Item label="Entidade contratante">{c.organization.name}</Item>
          <Item label="Secretaria">{c.secretariat?.name ?? '—'}</Item>
          <Item label="Unidade gestora">{c.managingUnit?.name ?? 'Não informada'}</Item>
          <Item label="Categoria">{c.category.name}</Item>
          <Item label="Origem">
            {PROCUREMENT_ORIGINS[c.procurementOrigin]}
            {c.biddingModality ? ` · ${BIDDING_MODALITIES[c.biddingModality]}` : ''}
          </Item>
          <Item label="Vigência">
            <span className="tabular-nums">
              {formatDay(c.startsOn)} a {formatDay(c.endsOn)}
            </span>
            {c.status === 'active' || c.status === 'suspended' ? (
              <p className="text-xs text-fg-muted">{endsLabel(c.daysToEnd)}</p>
            ) : null}
          </Item>
          <Item label="Valor original">
            <span className="tabular-nums">{formatMoney(c.values?.original ?? c.globalValue)}</span>
          </Item>
          <Item label="Valor vigente">
            <span className="tabular-nums">{formatMoney(c.currentValue)}</span>
          </Item>
          {c.approvedAt ? (
            <Item label="Aprovação">
              {c.approvedBy ?? '—'} em {formatDateTime(c.approvedAt)}
            </Item>
          ) : null}
          {c.statusReason && c.status !== 'active' ? (
            <Item label="Motivo da situação">{c.statusReason}</Item>
          ) : null}
        </Facts>
      </Card>
      <Card>
        <CardHeader title="Responsáveis vigentes" />
        <div className="p-5 text-sm">
          {active === null ? (
            <p className="text-fg-muted">Seu perfil não consulta as designações.</p>
          ) : active.length === 0 ? (
            <p className="text-fg-muted" data-testid="no-designations">
              Nenhum gestor ou fiscal vigente.
            </p>
          ) : (
            <ul className="space-y-2">
              {active.map((d) => (
                <li key={d.id}>
                  <p className="font-medium text-fg">{d.person}</p>
                  <p className="text-fg-muted">
                    {DESIGNATION_ROLES[d.role]}
                    {d.isSubstitute ? ' (substituto)' : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
      <Card className="lg:col-span-3">
        <CardHeader title="Últimos registros" />
        <EventList items={c.latestEvents} />
        <div className="border-t border-line p-4 text-sm">
          <Link href={`/contratos/${c.id}?aba=historico`} className="text-primary hover:underline">
            Ver a linha do tempo completa
          </Link>
        </div>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- dados gerais
export function DataTab({ c }: { c: ContractDetail }) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Identificação" />
        <Facts>
          <Item label="Número">{c.number}</Item>
          <Item label="Exercício">{c.year}</Item>
          <Item label="Instrumento">
            {INSTRUMENT_TYPES[c.instrumentType]}
            {c.instrumentNumber ? ` nº ${c.instrumentNumber}` : ''}
          </Item>
          <Item label="Processo">{dash(c.processNumber)}</Item>
          <Item label="Procedimento">{dash(c.procurementNumber)}</Item>
          <Item label="Categoria">{c.category.name}</Item>
          <Item label="Características">
            {c.characteristics.length ? c.characteristics.map((x) => x.name).join(', ') : '—'}
          </Item>
        </Facts>
        <div className="space-y-3 border-t border-line p-5 text-sm">
          <div>
            <p className="text-fg-muted">Objeto</p>
            <p className="mt-0.5 font-medium text-fg">{c.object}</p>
          </div>
          {c.objectDetails ? (
            <div>
              <p className="text-fg-muted">Detalhamento</p>
              <p className="mt-0.5 whitespace-pre-line text-fg">{c.objectDetails}</p>
            </div>
          ) : null}
        </div>
      </Card>
      <Card>
        <CardHeader title="Origem e fundamento legal" />
        <Facts>
          <Item label="Origem da contratação">{PROCUREMENT_ORIGINS[c.procurementOrigin]}</Item>
          <Item label="Modalidade">
            {c.biddingModality ? BIDDING_MODALITIES[c.biddingModality] : 'Não se aplica'}
          </Item>
          <Item label="Licitação">
            {c.biddingNumber
              ? `${c.biddingNumber}${c.biddingYear ? `/${c.biddingYear}` : ''}`
              : '—'}
          </Item>
          <Item label="Regime jurídico">{LEGAL_REGIMES[c.legalRegime]}</Item>
          <Item label="Fundamento">
            {[
              c.legalBasis,
              c.legalArticle && `art. ${c.legalArticle}`,
              c.legalItem && `inciso ${c.legalItem}`,
            ]
              .filter(Boolean)
              .join(', ') || '—'}
          </Item>
          <Item label="PNCP">
            {c.pncpUrl ? (
              <a
                href={c.pncpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                {c.pncpControlNumber ?? 'Abrir no PNCP'}
              </a>
            ) : (
              dash(c.pncpControlNumber)
            )}
          </Item>
          <Item label="Contratação no PNCP">
            {c.pncpPurchaseControlNumber
              ? `${c.pncpPurchaseControlNumber}${c.pncpAtaSequence ? ` · ata ${c.pncpAtaSequence}` : ''}`
              : '—'}
          </Item>
        </Facts>
      </Card>
      <Card>
        <CardHeader title="Partes e registro" />
        <Facts>
          <Item label="Entidade contratante">{c.organization.name}</Item>
          <Item label="Secretaria">{c.secretariat?.name ?? '—'}</Item>
          <Item label="Unidade gestora">{c.managingUnit?.name ?? 'Não informada'}</Item>
          <Item label="Cadastrado por">
            {dash(c.createdBy)} em {formatDateTime(c.createdAt)}
          </Item>
          <Item label="Última alteração">{formatDateTime(c.updatedAt)}</Item>
          {c.notes ? <Item label="Observações">{c.notes}</Item> : null}
        </Facts>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ fornecedor
export function SupplierTab({ c }: { c: ContractDetail }) {
  const r = c.supplierRepresentative;
  return (
    <Card>
      <CardHeader title="Fornecedor contratado" />
      <Facts>
        <Item label="Razão social ou nome">
          <Link href={`/fornecedores/${c.supplier.id}`} className="text-primary hover:underline">
            {c.supplier.name}
          </Link>
        </Item>
        <Item label="CNPJ ou CPF">
          <span className="tabular-nums">{c.supplier.document}</span>
        </Item>
        <Item label="Contato">
          {[c.supplierContact.email, c.supplierContact.phone].filter(Boolean).join(' · ') || '—'}
        </Item>
        <Item label="Representante legal">{r ? r.name : 'Não informado'}</Item>
        {r ? (
          <Item label="Contato do representante">
            {[r.email, r.phone].filter(Boolean).join(' · ') || '—'}
          </Item>
        ) : null}
      </Facts>
      <p className="border-t border-line p-4 text-sm text-fg-muted">
        Certidões, contas e contatos ficam no{' '}
        <Link href={`/fornecedores/${c.supplier.id}`} className="text-primary hover:underline">
          cadastro do fornecedor
        </Link>
        .
      </p>
    </Card>
  );
}

// --------------------------------------------------------------------- valores
export async function ValuesTab({ c }: { c: ContractDetail }) {
  const result = await load(() => api<ContractValueLedger>(`/v1/contracts/${c.id}/values`));
  if (result.error) return <Problem error={result.error} />;
  const { values, entries } = result.data;
  const rows: [string, string][] = [
    ['Valor original', values.original],
    ['Acréscimos', values.additions],
    ['Supressões', values.suppressions],
    ['Reajustes', values.readjustments],
    ['Repactuações', values.repactuations],
    ['Revisões', values.revisions],
  ];
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Composição do valor"
          description="O valor vigente é a soma do livro de valores, calculada no banco."
        />
        <Facts>
          {rows.map(([label, v]) => (
            <Item key={label} label={label}>
              <span className="tabular-nums">{formatMoney(v)}</span>
            </Item>
          ))}
          <Item label="Valor vigente">
            <span className="tabular-nums text-lg" data-testid="current-value">
              {formatMoney(values.current)}
            </span>
          </Item>
          <Item label="Valor estimado">
            {c.estimatedValue ? formatMoney(c.estimatedValue) : '—'}
          </Item>
          <Item label="Data-base">{formatDay(c.baseDate)}</Item>
        </Facts>
        {c.financialNotes ? (
          <p className="border-t border-line p-4 text-sm text-fg">{c.financialNotes}</p>
        ) : null}
      </Card>
      <Card>
        <CardHeader
          title="Livro de valores"
          description="Lançamentos não são editados nem apagados."
        />
        {entries.length === 0 ? (
          <EmptyState
            title="Nenhum lançamento"
            description="O valor original entra no livro quando o contrato é aprovado."
          />
        ) : (
          <Table>
            <caption className="sr-only">Lançamentos do livro de valores</caption>
            <thead>
              <tr>
                <Th>Data</Th>
                <Th>Tipo</Th>
                <Th>Descrição</Th>
                <Th className="text-right">Valor</Th>
                <Th>Registrado por</Th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <Td className="tabular-nums">{formatDay(e.effectiveOn)}</Td>
                  <Td>{VALUE_ENTRY_KINDS[e.kind]}</Td>
                  <Td>{e.description}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(e.amount)}</Td>
                  <Td>{dash(e.createdBy)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

// -------------------------------------------------------------------- vigência
export function ValidityTab({ c }: { c: ContractDetail }) {
  const running = c.status === 'active' || c.status === 'suspended';
  return (
    <Card>
      <CardHeader title="Vigência e prazos" />
      <Facts>
        <Item label="Assinatura">{formatDay(c.signedOn)}</Item>
        <Item label="Publicação">{formatDay(c.publishedOn)}</Item>
        <Item label="Início da execução">{formatDay(c.executionStartsOn)}</Item>
        <Item label="Início da vigência">{formatDay(c.startsOn)}</Item>
        <Item label="Fim da vigência">
          {formatDay(c.endsOn)}
          {running ? <p className="text-xs text-fg-muted">{endsLabel(c.daysToEnd)}</p> : null}
        </Item>
        <Item label="Encerramento previsto">{formatDay(c.expectedEndOn)}</Item>
        <Item label="Prazo">
          {c.termQuantity && c.termUnit ? `${c.termQuantity} ${TERM_UNITS[c.termUnit]}` : '—'}
        </Item>
        <Item label="Regime de vigência">
          {c.validityRegime ? VALIDITY_REGIMES[c.validityRegime] : '—'}
        </Item>
        <Item label="Possibilidade de prorrogação">
          {EXTENSION_POSSIBILITIES[c.extensionPossibility]}
        </Item>
      </Facts>
      {c.isExpired ? (
        <p className="mx-5 mb-5 rounded-lg border border-critical-line bg-critical-soft px-3 py-2 text-sm text-critical-fg">
          A vigência terminou e não há prorrogação registrada. Registre o termo aditivo de
          prorrogação, se houver, ou encerre o contrato. A plataforma não presume prorrogação.
        </p>
      ) : null}
      {c.termNotes ? <p className="border-t border-line p-4 text-sm">{c.termNotes}</p> : null}
    </Card>
  );
}

// ----------------------------------------------------------------------- itens
export function ItemsTab({ c }: { c: ContractDetail }) {
  const draft = c.status === 'draft';
  const itemsDiffer = c.items.length > 0 && c.itemsTotal !== null && c.itemsTotal !== c.globalValue;
  return (
    <Card>
      <CardHeader
        title="Itens"
        description={
          itemsDiffer
            ? `A soma dos itens (${formatMoney(c.itemsTotal)}) difere do valor global.`
            : draft
              ? 'No rascunho os itens podem ser incluídos, alterados e excluídos.'
              : 'Quantidade, unidade e preço só mudam por termo aditivo.'
        }
        {...(c.can.manageItems && draft
          ? { action: <ItemDialog action={saveItem} contractId={c.id} status={c.status} /> }
          : {})}
      />
      {c.items.length === 0 ? (
        <EmptyState title="Contrato sem itens cadastrados" />
      ) : (
        <Table>
          <caption className="sr-only">Itens do contrato</caption>
          <thead>
            <tr>
              <Th>#</Th>
              <Th>Descrição</Th>
              <Th>Unidade</Th>
              <Th className="text-right">Quantidade</Th>
              <Th className="text-right">Executado</Th>
              <Th className="text-right">Saldo</Th>
              <Th className="text-right">Preço unitário</Th>
              <Th className="text-right">Total</Th>
              {c.can.manageItems ? <Th className="sr-only">Ações</Th> : null}
            </tr>
          </thead>
          <tbody>
            {c.items.map((i) => (
              <tr key={i.id}>
                <Td>{i.position}</Td>
                <Td>
                  {i.description}
                  {i.code || i.brandModel ? (
                    <p className="text-xs text-fg-subtle">
                      {[i.code, i.brandModel].filter(Boolean).join(' · ')}
                    </p>
                  ) : null}
                </Td>
                <Td>{i.unit}</Td>
                <Td className="text-right tabular-nums">{formatQuantity(i.quantity)}</Td>
                <Td className="text-right tabular-nums">{formatQuantity(i.executedQuantity)}</Td>
                <Td className="text-right tabular-nums">{formatQuantity(i.remainingQuantity)}</Td>
                <Td className="text-right tabular-nums">{formatMoney(i.unitPrice)}</Td>
                <Td className="text-right tabular-nums">{formatMoney(i.total)}</Td>
                {c.can.manageItems ? (
                  <Td>
                    <div className="flex justify-end gap-1">
                      <ItemDialog action={saveItem} contractId={c.id} status={c.status} item={i} />
                      {draft ? (
                        <ReasonAction
                          action={removeItem}
                          fields={{ id: i.id, contractId: c.id }}
                          label="Excluir"
                          title={`Excluir o item ${i.position}`}
                          description="Só no rascunho. Informe o motivo."
                          confirmLabel="Excluir item"
                          variant="ghost"
                        />
                      ) : null}
                    </div>
                  </Td>
                ) : null}
              </tr>
            ))}
          </tbody>
          {c.itemsTotal !== null ? (
            <tfoot>
              <tr>
                <Td colSpan={7} className="text-right font-medium">
                  Total dos itens
                </Td>
                <Td className="text-right font-medium tabular-nums">{formatMoney(c.itemsTotal)}</Td>
                {c.can.manageItems ? <Td /> : null}
              </tr>
            </tfoot>
          ) : null}
        </Table>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- responsáveis
export function DesignationsTab({
  c,
  members,
  units,
  acts,
}: {
  c: ContractDetail;
  members: DesignableMember[];
  units: { id: string; name: string }[];
  acts: { id: string; title: string }[];
}) {
  const today = new Date().toISOString().slice(0, 10);
  const byId = new Map((c.designations ?? []).map((d) => [d.id, d]));
  const replaceable = (c.designations ?? [])
    .filter((d) => (d.state === 'vigente' || d.state === 'futura') && !d.replacedByDesignationId)
    .map((d) => ({ id: d.id, label: `${d.person} · ${DESIGNATION_ROLES[d.role]}` }));
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Gestores e fiscais"
          description="Histórico completo: designações encerradas, substituídas e revogadas continuam aqui."
        />
        {c.designations === null ? (
          <p className="p-5 text-sm text-fg-muted">Seu perfil não consulta as designações.</p>
        ) : c.designations.length === 0 ? (
          <EmptyState title="Nenhum gestor ou fiscal designado" />
        ) : (
          <Table data-testid="designations">
            <caption className="sr-only">Designações do contrato</caption>
            <thead>
              <tr>
                <Th>Servidor</Th>
                <Th>Função</Th>
                <Th>Período</Th>
                <Th>Ato</Th>
                <Th>Situação</Th>
                {c.can.designate ? <Th className="sr-only">Ações</Th> : null}
              </tr>
            </thead>
            <tbody>
              {c.designations.map((d) => (
                <tr key={d.id}>
                  <Td>
                    <p className="font-medium text-fg">{d.person}</p>
                    {d.orgUnit ? <p className="text-xs text-fg-subtle">{d.orgUnit.name}</p> : null}
                  </Td>
                  <Td>
                    {DESIGNATION_ROLES[d.role]}
                    {d.isSubstitute ? ' (substituto)' : ''}
                  </Td>
                  <Td className="tabular-nums">
                    {formatDay(d.startsOn)}
                    {d.endsOn ? ` a ${formatDay(d.endsOn)}` : ' em diante'}
                  </Td>
                  <Td>
                    {d.actNumber ?? '—'}
                    {d.designatedOn ? (
                      <p className="text-xs text-fg-subtle">de {formatDay(d.designatedOn)}</p>
                    ) : null}
                    {d.actDocumentId ? (
                      <a
                        href={`/contratos/documentos/${d.actDocumentId}/arquivo`}
                        className="text-xs text-primary hover:underline"
                      >
                        Baixar portaria
                      </a>
                    ) : null}
                  </Td>
                  <Td>
                    <Badge tone={STATE_TONE[d.state]}>{DESIGNATION_STATES[d.state]}</Badge>
                    {d.replacesDesignationId && byId.get(d.replacesDesignationId) ? (
                      <p className="text-xs text-fg-subtle">
                        substitui {byId.get(d.replacesDesignationId)!.person}
                      </p>
                    ) : null}
                    {d.replacedByDesignationId && byId.get(d.replacedByDesignationId) ? (
                      <p className="text-xs text-fg-subtle">
                        substituído por {byId.get(d.replacedByDesignationId)!.person}
                      </p>
                    ) : null}
                    {d.revokeReason ? (
                      <p className="text-xs text-fg-subtle">Motivo: {d.revokeReason}</p>
                    ) : null}
                  </Td>
                  {c.can.designate ? (
                    <Td>
                      {d.state === 'vigente' || d.state === 'futura' ? (
                        <ReasonAction
                          action={revokeDesignation}
                          fields={{ id: d.id, contractId: c.id }}
                          label="Revogar"
                          title={`Revogar a designação de ${d.person}`}
                          description="Use para designação feita por engano. Para trocar o responsável, registre uma substituição."
                          confirmLabel="Revogar"
                          variant="ghost"
                        />
                      ) : null}
                    </Td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {c.can.designate ? (
        <Card>
          <CardHeader
            title="Designar ou substituir"
            description="O servidor recebe um aviso no sistema e passa a ver o contrato."
          />
          <div className="p-5">
            <DesignationForm
              action={designate}
              contractId={c.id}
              members={members}
              today={today}
              units={units}
              acts={acts}
              replaceable={replaceable}
            />
          </div>
        </Card>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ documentos
export async function DocumentsTab({ c, all }: { c: ContractDetail; all: boolean }) {
  const result = await load(() =>
    api<ContractDocumentList>(`/v1/contracts/${c.id}/documents${all ? '?todas=true' : ''}`),
  );
  if (result.error) return <Problem error={result.error} />;
  const docs = result.data.items;
  const canAdd = c.can.manageDocuments && c.status !== 'cancelled';
  return (
    <Card>
      <CardHeader
        title="Documentos"
        description="Arquivos guardados com hash de integridade. Nada é apagado: versões antigas e cancelamentos ficam no histórico."
        {...(canAdd
          ? { action: <DocumentDialog action={addContractDocument} contractId={c.id} /> }
          : {})}
      />
      <div className="flex justify-end border-b border-line px-5 py-2 text-sm">
        <Link
          href={`/contratos/${c.id}?aba=documentos${all ? '' : '&todas=1'}`}
          className="text-primary hover:underline"
        >
          {all
            ? 'Mostrar só as versões vigentes'
            : 'Mostrar também versões anteriores e canceladas'}
        </Link>
      </div>
      {docs.length === 0 ? (
        <EmptyState
          title="Nenhum documento"
          description="Anexe o contrato assinado, o edital, a publicação e as portarias."
        />
      ) : (
        <Table>
          <caption className="sr-only">Documentos do contrato</caption>
          <thead>
            <tr>
              <Th>Documento</Th>
              <Th>Tipo</Th>
              <Th>Versão</Th>
              <Th>Data</Th>
              <Th>Situação</Th>
              <Th>Enviado por</Th>
              <Th className="sr-only">Ações</Th>
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id}>
                <Td>
                  <a
                    href={`/contratos/documentos/${d.id}/arquivo`}
                    className="font-medium text-primary hover:underline"
                  >
                    {d.title}
                  </a>
                  <p className="text-xs text-fg-subtle">
                    {d.file.name} · {Math.max(1, Math.round(d.file.sizeBytes / 1024))} KB
                  </p>
                </Td>
                <Td>{CONTRACT_DOCUMENT_KINDS[d.kind]}</Td>
                <Td className="tabular-nums">{d.version}</Td>
                <Td className="tabular-nums">{formatDay(d.documentDate)}</Td>
                <Td>
                  <Badge tone={DOC_TONE[d.status]}>{CONTRACT_DOCUMENT_STATUSES[d.status]}</Badge>
                  {d.statusReason ? (
                    <p className="text-xs text-fg-subtle">Motivo: {d.statusReason}</p>
                  ) : null}
                </Td>
                <Td>
                  {dash(d.createdBy)}
                  <p className="text-xs text-fg-subtle">{formatDateTime(d.createdAt)}</p>
                </Td>
                <Td>
                  {canAdd && d.status === 'current' ? (
                    <div className="flex justify-end gap-1">
                      <DocumentDialog action={addContractDocument} contractId={c.id} replaces={d} />
                      <ReasonAction
                        action={cancelContractDocument}
                        fields={{ id: d.id, contractId: c.id }}
                        label="Cancelar"
                        title={`Cancelar "${d.title}"`}
                        description="Use para documento lançado por engano. Se for uma nova versão, a anterior volta a valer."
                        confirmLabel="Cancelar documento"
                        variant="ghost"
                      />
                    </div>
                  ) : null}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

// -------------------------------------------------------------- linha do tempo
const EVENTS_PAGE = 30;

function EventList({ items }: { items: ContractDetail['latestEvents'] }) {
  if (items.length === 0) return <EmptyState title="Nenhum registro ainda" />;
  return (
    <ol className="divide-y divide-line" data-testid="timeline">
      {items.map((e) => (
        <li
          key={e.id}
          className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3 text-sm"
        >
          <div>
            <p className="font-medium text-fg">{CONTRACT_EVENT_TYPES[e.type]}</p>
            <p className="text-fg-muted">{e.description}</p>
            {e.documentId ? (
              <a
                href={`/contratos/documentos/${e.documentId}/arquivo`}
                className="text-xs text-primary hover:underline"
              >
                Documento relacionado
              </a>
            ) : null}
          </div>
          <p className="text-xs text-fg-subtle tabular-nums">
            {formatDateTime(e.occurredAt)}
            {e.actor ? ` · ${e.actor}` : ''}
          </p>
        </li>
      ))}
    </ol>
  );
}

export async function TimelineTab({ c, page }: { c: ContractDetail; page: number }) {
  const result = await load(() =>
    api<ContractEventList>(
      `/v1/contracts/${c.id}/events?limit=${EVENTS_PAGE}&offset=${(page - 1) * EVENTS_PAGE}`,
    ),
  );
  if (result.error) return <Problem error={result.error} />;
  return (
    <Card>
      <CardHeader
        title="Linha do tempo"
        description="Cada ação sobre o contrato fica registrada aqui, sem edição nem exclusão."
      />
      <EventList items={result.data.items} />
      {result.data.total > EVENTS_PAGE ? (
        <div className="flex justify-end border-t border-line p-4">
          <Pagination
            page={page}
            pageCount={Math.ceil(result.data.total / EVENTS_PAGE)}
            hrefFor={(p) => `/contratos/${c.id}?aba=historico&pagina=${p}`}
          />
        </div>
      ) : null}
    </Card>
  );
}
